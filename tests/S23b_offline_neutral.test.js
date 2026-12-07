'use strict';
// Maya Stage 1 S23b — B10 / D-4: offline "কী করো" small-talk is NEUTRAL.
// Prime-approved D-4: Maya never fabricates her own state in the offline
// "কী করো" branch (no sleeping/eating/resting/activity claims about
// herself). Greeting / how-are-you branches must stay byte-identical in
// behaviour (regression). Also covers the S12 stale comment in
// lib/sessionManager.js (normalizePhone no longer delegates to coreKernel).
// plain node:test + node:assert/strict. Run: node tests/S23b_offline_neutral.test.js
// (also picked up by tests/run-all.js / npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mayaCore = require(path.join(APP_ROOT, 'lib/mayaCore'));

// য়-এর দুই এনকোডিং (U+09DF একক কোডপয়েন্ট / য U+09AF + ় U+09BC) এক করে
// নেওয়া — যাতে টেস্টের literal আর সোর্সের literal-এর এনকোডিং-পার্থক্যে ভুল
// FAIL না হয়। lib/mayaCore.normalizeBn-এর মতোই (S17 প্যাটার্ন)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');

const SRC = fs.readFileSync(path.join(APP_ROOT, 'lib/mayaCore.js'), 'utf8');
// শুধু "কী করো" শাখাটুকু (কি কর/কী কর শর্ত থেকে কেমন-আছো শাখা পর্যন্ত)।
const BRANCH = (() => {
    const start = SRC.indexOf("কি\\s*কর|কী\\s*কর");
    const end = SRC.indexOf("কেমন\\s*আছ", start);
    assert.ok(start > 0 && end > start, 'কী করো শাখা খুঁজে পেতে হবে');
    return SRC.slice(start, end);
})();

// HEAD (e93d1b54)-এ এই শাখায় থাকা সব বানানো নিজ-অবস্থার দাবি —
// একটিও আর থাকা চলবে না (ঘুম / সকালের কাজ / গল্পগুজব / চা+ফোন /
// বসে থাকা / অবসর কাটানো / banglish বসে থাকা+ফোন দেখা)।
const FABRICATED = [
    'শুয়ে আছি',
    'ঘুম আসছে না',
    'সকালের কাজকর্ম গুছিয়ে নিচ্ছিলাম',
    'গল্পগুজব করছিলাম',
    'চা খেতে খেতে ফোন দেখছিলাম',
    'অবসর সময় কাটাচ্ছিলাম',
    'বসে আছি',
    'boshe achi',
    'phone dekhtesilam',
    'জাগনা কেন',
];

// ---- 1. সোর্স-স্তর: বানানো দাবিগুলো শাখা থেকে গেছে ----
test('S23b/1: "কী করো" শাখার সোর্সে কোনো বানানো নিজ-অবস্থার দাবি নেই', () => {
    for (const frag of FABRICATED) {
        assert.ok(
            !norm(BRANCH).includes(norm(frag)),
            `শাখায় "${frag}" থাকা চলবে না`
        );
    }
});

test('S23b/2: শাখায় নিরপেক্ষ উত্তর আছে (tumi + apni + banglish)', () => {
    assert.ok(norm(BRANCH).includes(norm('এইতো, তুমি কী করছো?')), 'tumi নিরপেক্ষ উত্তর থাকতে হবে');
    assert.ok(norm(BRANCH).includes(norm('এইতো, আপনি কী করছেন?')), 'apni নিরপেক্ষ উত্তর থাকতে হবে');
    assert.ok(BRANCH.includes('Eito, tumi ki korteso?'), 'banglish নিরপেক্ষ উত্তর থাকতে হবে');
    assert.ok(BRANCH.includes('Eito, tomar ki khobor?'), 'banglish দ্বিতীয় নিরপেক্ষ উত্তর থাকতে হবে');
});

// ---- 2. আচরণ-স্তর: আসল getOfflineSmartReply (exported) নিরপেক্ষ উত্তর দেয় ----
test('S23b/3: "কী করো" (tumi) → "এইতো, তুমি কী করছো?"', () => {
    const out = mayaCore.getOfflineSmartReply('কী করো', 'auto', 'tumi');
    assert.equal(norm(out), norm('এইতো, তুমি কী করছো?'));
});

test('S23b/4: "তুমি কী করছো?" / "কি করো" রূপভেদেও একই নিরপেক্ষ উত্তর', () => {
    assert.equal(norm(mayaCore.getOfflineSmartReply('তুমি কী করছো?', 'auto', 'tumi')), norm('এইতো, তুমি কী করছো?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('কি করো', 'auto', 'tumi')), norm('এইতো, তুমি কী করছো?'));
});

test('S23b/5: apni স্টাইলে নিরপেক্ষ উত্তর + rotation-এ দ্বিতীয় নিরপেক্ষ উত্তর', () => {
    const key = 's23b-apni';
    assert.equal(norm(mayaCore.getOfflineSmartReply('কী করো', 'auto', 'apni', false, false, key)), norm('এইতো, আপনি কী করছেন?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('কী করো', 'auto', 'apni', false, false, key)), norm('এইতো, বলুন কী খবর?'));
});

test('S23b/6: tumi rotation-এ দ্বিতীয় উত্তরও নিরপেক্ষ ("বলো তোমার কী খবর?")', () => {
    const key = 's23b-tumi';
    assert.equal(norm(mayaCore.getOfflineSmartReply('কী করো', 'auto', 'tumi', false, false, key)), norm('এইতো, তুমি কী করছো?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('কী করো', 'auto', 'tumi', false, false, key)), norm('এইতো, বলো তোমার কী খবর?'));
});

test('S23b/7: banglish "ki koro" → নিরপেক্ষ, rotation-সহ', () => {
    const key = 's23b-banglish';
    assert.equal(mayaCore.getOfflineSmartReply('ki koro', 'auto', 'tumi', false, false, key), 'Eito, tumi ki korteso?');
    assert.equal(mayaCore.getOfflineSmartReply('ki koro', 'auto', 'tumi', false, false, key), 'Eito, tomar ki khobor?');
});

test('S23b/8: কোনো "কী করো" উত্তরে বানানো দাবির অংশ নেই', () => {
    const outs = [
        mayaCore.getOfflineSmartReply('কী করো', 'auto', 'tumi'),
        mayaCore.getOfflineSmartReply('কী করো', 'auto', 'apni'),
        mayaCore.getOfflineSmartReply('ki koro', 'auto', 'tumi'),
        mayaCore.getOfflineSmartReply('তুমি কি করতেছো?', 'auto', 'tumi'),
    ];
    for (const out of outs) {
        for (const frag of FABRICATED) {
            assert.ok(!norm(out).includes(norm(frag)), `উত্তরে "${frag}" থাকা চলবে না, পেলাম: ${out}`);
        }
    }
});

// ---- 3. রিগ্রেশন: সালাম / কেমন-আছো শাখা আগের মতোই আছে ----
test('S23b/9: সালাম শাখা অপরিবর্তিত (tumi + apni + banglish)', () => {
    assert.equal(norm(mayaCore.getOfflineSmartReply('সালাম', 'auto', 'tumi')), norm('ওয়ালাইকুমুস সালাম! কেমন আছো?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('সালাম', 'auto', 'apni')), norm('ওয়ালাইকুমুস সালাম! কেমন আছেন?'));
    assert.equal(mayaCore.getOfflineSmartReply('salam', 'auto', 'tumi'), 'Walaikumus salam! Kemon acho?');
});

test('S23b/10: কেমন-আছো শাখা অপরিবর্তিত (tumi + apni + banglish)', () => {
    assert.equal(norm(mayaCore.getOfflineSmartReply('কেমন আছো', 'auto', 'tumi')), norm('আলহামদুলিল্লাহ ভালো আছি! তুমি কেমন আছো?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('কেমন আছেন', 'auto', 'apni')), norm('আলহামদুলিল্লাহ ভালো আছি, আপনি কেমন আছেন?'));
    assert.equal(mayaCore.getOfflineSmartReply('kemon acho', 'auto', 'tumi'), 'Alhamdulillah bhalo achi! Tumi kemon acho?');
});

test('S23b/11: হাই/হ্যালো শাখা অপরিবর্তিত', () => {
    assert.equal(norm(mayaCore.getOfflineSmartReply('হাই', 'auto', 'tumi')), norm('হ্যালো! কেমন আছো?'));
    assert.equal(norm(mayaCore.getOfflineSmartReply('হ্যালো', 'auto', 'apni')), norm('হ্যালো! কেমন আছেন?'));
});

// ---- 4. sessionManager stale comment ফিক্স ----
test('S23b/12: sessionManager কমেন্টে আর coreKernel-delegate দাবি নেই', () => {
    const sm = fs.readFileSync(path.join(APP_ROOT, 'lib/sessionManager.js'), 'utf8');
    assert.ok(!sm.includes('delegates to coreKernel.normalizeCanonicalPhone'), 'stale coreKernel delegate দাবি থাকা চলবে না');
    assert.ok(!sm.includes('coreKernel.normalizeCanonicalPhone'), 'sessionManager-এ coreKernel.normalizeCanonicalPhone উল্লেখ থাকা চলবে না');
    assert.ok(sm.includes('inlined in settings.js'), 'normalizer settings.js-এ inlined — এই কমেন্ট থাকতে হবে');
});
