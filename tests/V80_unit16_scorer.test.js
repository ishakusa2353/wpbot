'use strict';
/**
 * v8.0 U16 A1.2 — scorer: fuzzy rung + margin rule (lib/media/apkMatch.js).
 *
 * Live 2026-12-03 18:21 (Railway logs, runs 1–18):
 *  - `.apk karnelsu` → Aptoide best score=2 ("KernelSU") — exact-name
 *    match scored 2, so the bot asked instead of sending. The scorer
 *    had NO fuzzy rung: 'karnelsu' vs 'kernelsu' (one substitution)
 *    must score 90 + store 2 = 92 ≥ 40 → auto-send.
 *  - `.apk lite` → three Lite apps all at 97 → the bot silently sent
 *    one. A top-two tie must ASK, never silently pick (margin rule).
 *  - `.apk gta6` → best "Guess the Animal" (6) — still < 40, so it
 *    asks; the fuzzy rung must NOT rescue it (length < 5, no rung).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const apkMatch = require('../lib/media/apkMatch');

test('V80/U16-A1.2: karnelsu → KernelSU 92 (fuzzy edit-1 90 + store 2)', () => {
    assert.equal(apkMatch.nameScore('karnelsu', 'KernelSU'), 90);
    // Live Aptoide pick's store values (downloads ~100 → +2, no rating):
    // 90 (fuzzy) + 0 (package) + 2 (store) = 92 ≥ 40 → auto-send.
    const s = apkMatch.scoreCandidate('karnelsu', {
        name: 'KernelSU', package: 'me.weihu.kernelsu', downloads: 100, rating: 0,
    });
    assert.equal(s.score, 92, `karnelsu score ${s.score} হওয়া উচিত 92`);
    assert.ok(s.score >= apkMatch.AUTO_SEND_MIN_SCORE, 'থ্রেশহোল্ডের উপরে');
});

test('V80/U16-A1.2: KarnelSU (capital) → same 90', () => {
    assert.equal(apkMatch.nameScore('KarnelSU', 'KernelSU'), 90);
    assert.equal(apkMatch.nameScore('karnelsu', 'kernelsu'), 90);
});

test('V80/U16-A1.2: edit-distance table (Damerau–Levenshtein)', () => {
    // Transposition costs 1 (facebok → facebook: insert 'o').
    assert.equal(apkMatch.damerauLevenshtein('facebok', 'facebook'), 1);
    assert.equal(apkMatch.nameScore('facebok', 'facebook'), 90);
    // Two edits → 80 (after the startsWith rung).
    assert.equal(apkMatch.damerauLevenshtein('karnelxu', 'kernelsu'), 2);
    assert.equal(apkMatch.nameScore('karnelxu', 'KernelSU'), 80);
    // Three edits → no fuzzy rung (falls through to token/substring).
    assert.equal(apkMatch.nameScore('karnelxxx', 'KernelSU'), 0);
    // Transposition: 'ab' → 'ba' is distance 1.
    assert.equal(apkMatch.damerauLevenshtein('ab', 'ba'), 1);
});

test('V80/U16-A1.2: fuzzy rung only for single-token queries, length ≥ 5', () => {
    // 'gta6' is 4 chars — no fuzzy rung, still 0 vs "Guess the Animal".
    assert.equal(apkMatch.nameScore('gta6', 'Guess the Animal'), 0);
    const gta = apkMatch.scoreCandidate('gta6', { name: 'Guess the Animal', downloads: 1000000, rating: 4.0 });
    assert.ok(gta.score < apkMatch.AUTO_SEND_MIN_SCORE, `gta6 score ${gta.score} — থ্রেশহোল্ডের নিচে থাকা উচিত`);
    // 1–2 char tokens never get the fuzzy rung.
    assert.equal(apkMatch.nameScore('ab', 'ac'), 0);
    // Multi-token queries never get the fuzzy rung (token rungs apply).
    assert.equal(apkMatch.nameScore('fire free', 'Free Fire Max'), 75, 'সব টোকেন মিললে 75 — fuzzy নয়');
});

test('V80/U16-A1.2: no regression — ghostlock / freefire / magisk pins', () => {
    assert.equal(apkMatch.nameScore('ghostlock', 'Ghost Lock'), 100);
    assert.equal(apkMatch.nameScore('freefire', 'Free Fire'), 100);
    assert.equal(apkMatch.nameScore('magisk', 'Magisk Manager'), 85);
    assert.equal(apkMatch.nameScore('whatsapp', 'WhatsApp'), 100);
    // Decoy stays below the threshold.
    const decoy = apkMatch.scoreCandidate('ghostlock', {
        name: '3D Space Ghost Blocks Skins Running Run Adventure Maps',
        package: 'com.caniwow.RunRunRunCCMGhoseV8', downloads: 5000000, rating: 4.2,
    });
    assert.ok(decoy.score < apkMatch.AUTO_SEND_MIN_SCORE, `decoy ${decoy.score} — থ্রেশহোল্ডের নিচে`);
});

test('V80/U16-A1.2: pickBest margin rule — top-two tie is NOT confident', () => {
    // The live `.apk lite` case: three Lite apps, all at 97.
    const lite = [
        { name: 'Facebook Lite', package: 'com.facebook.lite', downloads: 100000000, rating: 4.3 },
        { name: 'Messenger Lite', package: 'com.facebook.mlite', downloads: 50000000, rating: 4.2 },
        { name: 'imo Lite', package: 'com.imo.android.imoimlite', downloads: 10000000, rating: 4.1 },
    ];
    const r = apkMatch.pickBest('lite', lite);
    assert.ok(r.best, 'best থাকা উচিত');
    assert.ok(r.best.score >= apkMatch.AUTO_SEND_MIN_SCORE, 'best থ্রেশহোল্ডের উপরে');
    assert.equal(r.confident, false, 'টাই হলে confident নয় — জিজ্ঞেস করতে হবে');
    assert.equal(r.alternatives.length, 2, 'top-3 জিজ্ঞেসের জন্য ২টি বিকল্প');
});

test('V80/U16-A1.2: pickBest margin rule — clear winner stays confident', () => {
    // ghostlock: real 100 vs decoy ~15 — margin 85 > 10.
    const decoy = { name: '3D Space Ghost Blocks Skins Running Run Adventure Maps', package: 'com.caniwow.RunRunRunCCMGhoseV8', downloads: 5000000 };
    const real = { name: 'Ghost Lock', package: 'com.ghostlock.app', downloads: 100000 };
    const r = apkMatch.pickBest('ghostlock', [decoy, real]);
    assert.equal(r.best.package, 'com.ghostlock.app');
    assert.equal(r.confident, true);
    // karnelsu after the fuzzy fix: KernelSU 92 vs a weak second.
    const k = apkMatch.pickBest('karnelsu', [
        { name: 'KernelSU', package: 'me.weihu.kernelsu', downloads: 500000, rating: 4.5 },
        { name: 'Free Fire Max', package: 'com.dts.freefiremax', downloads: 1000000 },
    ]);
    assert.equal(k.best.package, 'me.weihu.kernelsu');
    assert.equal(k.confident, true);
    // A 0-point gap (both 100) is NOT enough — the near-tie rule asks.
    const close = apkMatch.pickBest('test', [
        { name: 'test', package: 'a.b', downloads: 1000000 },
        { name: 'test', package: 'c.d', downloads: 10000 },
    ]);
    // Both score 100 (exact) → margin 0 → not confident.
    assert.equal(close.confident, false);
});

test('V80/U16-A3.5: near-tie boundary — margin 9 asks, margin 10 sends, weak second never asks', () => {
    assert.equal(apkMatch.NEAR_TIE_MARGIN, 10);
    // Gap 9 + viable second (91 ≥ 40) → ASK.
    const nine = apkMatch.pickBest('alpha', [
        { name: 'Alpha', package: 'com.a' },
        { name: 'Alphab', package: 'com.b', downloads: 10 },
    ]);
    assert.equal(nine.best.score, 100);
    assert.equal(nine.alternatives[0].score, 91);
    assert.equal(nine.confident, false, 'margin 9 + viable second → ask');
    // Gap 10 + viable second (90 ≥ 40) → CONFIDENT (boundary is < 10).
    const ten = apkMatch.pickBest('alpha', [
        { name: 'Alpha', package: 'com.a' },
        { name: 'Alphab', package: 'com.b' },
    ]);
    assert.equal(ten.best.score, 100);
    assert.equal(ten.alternatives[0].score, 90);
    assert.equal(ten.confident, true, 'margin 10 → confident');
    // Gap 9 + WEAK second (39 < 40) → CONFIDENT (a weak second is not
    // a real contender, so it never forces an ask).
    const weak = apkMatch.pickBest('ab cd', [
        { name: 'Ab', package: 'com.abcd.app', downloads: 1000 },
        { name: 'Ab', package: 'com.ab.x', downloads: 10000 },
    ]);
    assert.equal(weak.best.score, 48);
    assert.equal(weak.alternatives[0].score, 39);
    assert.equal(weak.confident, true, 'margin 9 but second < 40 → confident');
});
