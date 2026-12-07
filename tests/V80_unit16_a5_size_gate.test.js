'use strict';
/**
 * v8.0 U16 A5 — shared size/quality gate (tests/V80_unit16_a5_size_gate.test.js).
 *
 * Prime-এর 23:13 লাইভ-টেস্ট অভিযোগ (6 স্ক্রিনশট) → SIZE-ROOT-CAUSE-AUDIT
 * (§0–§10) → একটাই শেয়ার্ড গেট lib/media/sizeGate.js, সব ডেলিভারি
 * পথে (repo-zip, APK, ভিডিও, অডিও)।
 *
 * What this pins:
 *  (a) G0 — decimal SI সর্বত্র (1 MB = 1,000,000 B): fmtSizeDecimal,
 *      sizeMbText, qualityLine, progressBar-সহ।
 *  (b) G1 — অজানা সাইজ = 'unknown' টিয়ার, কখনো 0/small নয়; repo.size
 *      (KB) fallback deliverRepo-তে।
 *  (c) G2 — একটাই টিয়ার টেবিল: auto ≤100MB, confirm 100–500MB,
 *      confirm-strong 500MB–1.8GB, link-only >1.8GB। confirm কার্ডে
 *      Prime-এর কথা + আসল সাইজ + সোর্স + 2টি হ্যাঁ/না চিপ; হ্যাঁ →
 *      resume (ডাউনলোড শুরু), না → বাতিল, মেয়াদ শেষ → কিছুই নয়।
 *  (d) G3 — ভিডিও bitrate ceiling (360p ≤ 800kbps), re-encode 2×+
 *      growth চেক, অডিও MAX 128kbps নরমালাইজ, APK কার্ডে ভার্সন
 *      বাধ্যতামূলক ('ভার্সন অজানা' যখন নেই) + আসল ফাইলনাম।
 *  (e) G4 — সৎ লেবেল: 'VERIFIED' শুধু আসল চেক হলে, নইলে
 *      "<সোর্স> • যাচাই হয়নি"; '✦ PRIME APP HUB • VERIFIED APK'
 *      হেডার আর নেই।
 *  (f) G5/G6 — declared-vs-actual 2×+ → থামা; in-stream drift
 *      10%+ → SIZE_DRIFT; অজানা সাইজে 25MB blind ক্যাপ।
 *  (g) step-named failure: preflight/ডাউনলোড/পাঠানো — আলাদা বার্তা।
 *
 * Fake/stub fixtures only — no network, no live WhatsApp. All JIDs are
 * fake (1234567890-style test domains). ffmpeg-নির্ভর টেস্টগুলো
 * ffmpeg না থাকলে skip করে (no-ffmpeg suite mode)।
 */

// Test-isolated media dir (never touch the real data/).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v80-u16-a5-test-tmp-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
process.env.MEDIA_TOKEN_FILE = path.join(TMP_ROOT, 'mediaTokens.json');

const test = require('node:test');
const assert = require('node:assert/strict');

const sizeGate = require('../lib/media/sizeGate');
const sizeConfirmStore = require('../lib/sizeConfirmStore');
const apkEngine = require('../lib/media/apkEngine');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const formatPicker = require('../lib/media/formatPicker');
const apkSources = require('../lib/media/apkSources');
const audioEngine = require('../lib/media/audioEngine');
const videoEngine = require('../lib/media/videoEngine');
const ffmpeg = require('../lib/media/ffmpeg');
const progressEngine = require('../lib/ui/progressEngine');

// ── fake sock / message ──────────────────────────────────────────────────
function fakeSock() {
    const sent = [];
    let n = 0;
    return {
        sent,
        user: { id: '111@test' },
        sendMessage: async (jid, content, opts) => {
            sent.push({ jid, content, opts });
            return { key: { id: `k-${++n}` } };
        },
    };
}
function fakeMsg(text) {
    return {
        key: { remoteJid: '1234567890@test', id: 'm1', fromMe: true },
        message: { conversation: text },
        messageTimestamp: Math.floor(Date.now() / 1000),
    };
}

// ── ffmpeg fixtures (M4 recipe) ──────────────────────────────────────────
let HAS_FFMPEG = false;
let FIXTURE_MP4 = '';
let FIXTURE_MP3_192 = '';
let FIXTURE_MP3_96 = '';
function runFfmpeg(args) {
    return new Promise((resolve) => {
        const c = spawn('ffmpeg', ['-y', ...args], { stdio: 'ignore' });
        c.on('error', () => resolve(false));
        c.on('close', (code) => resolve(code === 0));
    });
}
test.before(async () => {
    HAS_FFMPEG = await ffmpeg.probeFfmpeg();
    if (!HAS_FFMPEG) return;
    FIXTURE_MP4 = path.join(TMP_ROOT, 'clip.mp4');
    await runFfmpeg([
        '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', FIXTURE_MP4,
    ]);
    FIXTURE_MP3_192 = path.join(TMP_ROOT, 'tone192.mp3');
    FIXTURE_MP3_96 = path.join(TMP_ROOT, 'tone96.mp3');
    await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-b:a', '192k', FIXTURE_MP3_192]);
    await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-b:a', '96k', FIXTURE_MP3_96]);
});

// ── (a) G0 — decimal SI ─────────────────────────────────────────────────
test('A5/G0: fmtSizeDecimal — 1 MB = 1,000,000 B (54.4MB ভিডিও = 51.9 MiB নয়, একটাই সংখ্যা)', () => {
    assert.equal(sizeGate.fmtSizeDecimal(0), '0 B');
    assert.equal(sizeGate.fmtSizeDecimal(14431726), '14.4 MB', 'Free Fire 14,431,726 B');
    assert.equal(sizeGate.fmtSizeDecimal(54443265), '54.4 MB', 'Banjaara 54,443,265 B — কার্ডের 51.9 আর প্রগ্রেসের 54 একটাই ফাইল');
    assert.equal(sizeGate.fmtSizeDecimal(163400000), '163.4 MB');
    assert.equal(sizeGate.fmtSizeDecimal(1800000000), '1.80 GB');
    assert.equal(sizeGate.fmtSizeDecimal(100000000), '100.0 MB');
    assert.equal(sizeGate.fmtSizeDecimal(null), '0 B', 'null → 0 B (অজানা টিয়ার আলাদা — tierFor(null) = unknown)');
    assert.equal(sizeGate.fmtSizeDecimal(undefined), '0 B');
});

test('A5/G0: sizeMbText + qualityLine — decimal (20866662 B = 20.9 MB, 19.9 নয়)', () => {
    assert.equal(mediaCardBuilder.sizeMbText(20866662), '20.9 MB');
    assert.equal(formatPicker.sizeMbText(20866662), '20.9 MB');
    assert.equal(mediaCardBuilder.qualityLine('720p', 20866662), '🎚️ 720P HD • ▣ 20.9 MB');
    assert.equal(mediaCardBuilder.sizeMbText(0), '', '0 B-তে খালি (sizeMbText-এর পুরনো আচরণ)');
});

test('A5/G0: apkEngine.fmtSize এখন decimal (duality মৃত — fmtSize == fmtSizeDecimal)', () => {
    assert.equal(apkEngine.fmtSize(163400000), '163.4 MB');
    assert.equal(apkEngine.fmtSize(54443265), '54.4 MB');
    assert.equal(apkEngine.fmtSizeDecimal(163400000), '163.4 MB');
});

// ── (b/c) G1/G2 — tier table ────────────────────────────────────────────
test('A5/G2: tierFor — একটাই টেবিল, string টিয়ার (0 = unknown, কখনো auto নয়)', () => {
    assert.equal(sizeGate.tierFor(null), 'unknown');
    assert.equal(sizeGate.tierFor(0), 'unknown', 'preflight size=0 আর "ছোট" নয় — এটাই সবচেয়ে গভীর রুট');
    assert.equal(sizeGate.tierFor(100000000), 'auto');
    assert.equal(sizeGate.tierFor(100000001), 'confirm');
    assert.equal(sizeGate.tierFor(500000000), 'confirm');
    assert.equal(sizeGate.tierFor(500000001), 'confirm-strong');
    assert.equal(sizeGate.tierFor(1800000000), 'confirm-strong');
    assert.equal(sizeGate.tierFor(1800000001), 'link-only');
    assert.equal(apkEngine.tierFor(0), 'unknown');
    assert.equal(apkEngine.TIER1_MAX_BYTES, 100000000);
    assert.equal(apkEngine.TIER2_MAX_BYTES, 1800000000);
});

test('A5/G2: decideDownload — auto/confirm/link-only + confirmed শুধু confirm বাইপাস করে', () => {
    assert.equal(sizeGate.decideDownload({ sizeBytes: 50000000 }).tier, 'auto');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 50000000 }).action, 'auto');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 200000000 }).action, 'confirm');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 200000000 }).strong, false);
    assert.equal(sizeGate.decideDownload({ sizeBytes: 200000000, confirmed: true }).action, 'auto', 'হ্যাঁ-ট্যাপে confirm বাইপাস');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 1200000000 }).action, 'confirm');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 1200000000 }).tier, 'confirm-strong');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 1200000000 }).strong, true);
    assert.equal(sizeGate.decideDownload({ sizeBytes: 1200000000, confirmed: true }).action, 'auto');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 2000000000 }).action, 'link-only');
    assert.equal(sizeGate.decideDownload({ sizeBytes: 2000000000, confirmed: true }).action, 'link-only', 'link-only কখনো বাইপাস নয়');
    assert.equal(sizeGate.decideDownload({ sizeBytes: null }).tier, 'unknown');
    assert.equal(sizeGate.decideDownload({ sizeBytes: null }).action, 'unknown', 'অজানা সাইজে কার্ড নয় — blind স্ট্রিম 25MB ক্যাপ-সহ চলে (G1)');
});

// ── (c) G2 — confirm card ──────────────────────────────────────────────
test('A5/G2: buildConfirmCard — Prime-এর কথা + আসল সাইজ + সোর্স + 2টি চিপ (100MB+)', () => {
    const card = sizeGate.buildConfirmCard({ label: 'material-design-icons', sizeBytes: 200000000, source: 'GitHub', askId: 'abc12345' });
    assert.match(card.text, /একশো এমবির বেশি সাইজ, আপনি কি সত্যি ডাউনলোড করতে চাচ্ছেন\?/);
    assert.match(card.text, /200\.0 MB/, 'আসল সাইজ ছাপা হয়');
    assert.match(card.text, /GitHub/, 'সোর্স ছাপা হয়');
    assert.match(card.text, /material-design-icons/, 'লেবেল ছাপা হয়');
    assert.equal(card.buttons.length, 2, 'দুটো চিপ (3-চিপ নিয়মের ভেতরে)');
    assert.equal(card.buttons[0].id, '.sizeconfirm yes abc12345');
    assert.equal(card.buttons[1].id, '.sizeconfirm no abc12345');
    assert.equal(card.buttons[0].text, '✅ হ্যাঁ');
    assert.equal(card.buttons[1].text, '❌ না');
    assert.equal(card.buttons[0].type, 'quick_reply');
    assert.doesNotMatch(card.text, /↩/, 'কোনো ↩ নেই');
    assert.doesNotMatch(card.buttons[0].text, /[A-Z]{2,}/, 'ALL-CAPS নেই');
});

test('A5/G2: buildConfirmCard — strong variant (500MB+) শক্ত ভাষা', () => {
    const card = sizeGate.buildConfirmCard({ label: 'PUBG Mobile', sizeBytes: 1200000000, source: 'Aptoide', strong: true, askId: 'abc12345' });
    assert.match(card.text, /পাঁচশো এমবির বেশি সাইজ/);
    assert.match(card.text, /1\.20 GB/);
    assert.match(card.text, /Aptoide/);
    assert.equal(card.buttons.length, 2);
});

test('A5/G2: sizeConfirmError — resume descriptor serializable (স্টোরে যায়)', () => {
    const err = sizeGate.sizeConfirmError({
        kind: 'sgit', sizeBytes: 200000000, source: 'GitHub', title: 'x',
        resume: { kind: 'sgit', owner: 'google', repo: 'material-design-icons', branch: 'master' },
    });
    assert.equal(err.code, 'SIZE_CONFIRM_NEEDED');
    assert.equal(err.sizeGate.tier, 'confirm');
    assert.equal(err.sizeGate.sizeBytes, 200000000);
    assert.equal(JSON.parse(JSON.stringify(err.sizeGate.resume)).kind, 'sgit', 'resume JSON-এ যায়');
});

// ── (c) G2 — confirm store ─────────────────────────────────────────────
test('A5/G2: sizeConfirmStore — হ্যাঁ/না, টাইপ-ফলব্যাক, asker-আইসোলেশন, মেয়াদ, one-shot', () => {
    sizeConfirmStore.resetForTests();
    const chat = 'a5-store@test';
    const asker = '111@test';
    const other = '222@test';

    // (1) one-shot: প্রথম consume hit, দ্বিতীয়বার null (চ্যাটে তখন আর কোনো ask নেই)।
    const entry = sizeConfirmStore.registerConfirm({
        chatJid: chat, senderJid: asker, kind: 'apk', sizeBytes: 200000000,
        source: 'Aptoide', label: 'PUBG', resume: { kind: 'apk', query: 'pubg' },
    });
    assert.ok(entry.id, 'askId (.id) আছে');
    assert.equal(entry.askerJid, '111', 'asker canonicalized');
    assert.equal(entry.kind, 'apk');
    const hit = sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: asker, text: `.sizeconfirm yes ${entry.id}`,
    });
    assert.ok(hit, 'বাটন-ট্যাপে hit');
    assert.equal(hit.confirmed, true);
    assert.equal(hit.entry.kind, 'apk');
    assert.equal(hit.entry.resume.query, 'pubg');
    assert.equal(sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: asker, text: `.sizeconfirm yes ${entry.id}`,
    }), null, 'one-shot: দ্বিতীয় consume null');

    // (2) asker-আইসোলেশন: একই চ্যাটে 2টি ask খোলা থাকলে ভুল asker-এর
    // ট্যাপ কাজ করে না (exactly-one-in-chat fallback শুধু একটাই
    // খোলা ask থাকলে চলে)।
    const eA = sizeConfirmStore.registerConfirm({
        chatJid: chat, senderJid: asker, kind: 'apk', sizeBytes: 200000000,
        source: 'Aptoide', label: 'PUBG', resume: { kind: 'apk', query: 'pubg' },
    });
    const eB = sizeConfirmStore.registerConfirm({
        chatJid: chat, senderJid: other, kind: 'video', sizeBytes: 150000000,
        source: 'YouTube', label: 'Banjaara', resume: { kind: 'video' },
    });
    const wrongAsker = sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: other, text: `.sizeconfirm yes ${eA.id}`,
    });
    assert.equal(wrongAsker, null, 'অন্য asker-এর হ্যাঁ কাজ করে না (চ্যাটে 2টি ask খোলা)');
    const hitA = sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: asker, text: `.sizeconfirm yes ${eA.id}`,
    });
    assert.ok(hitA && hitA.confirmed, 'আসল asker-এর ট্যাপ কাজ করে');

    // (3) টাইপ করা হ্যাঁ/না (ফলব্যাক) — eB এখন চ্যাটে একা
    sizeConfirmStore.setStanzaId(eB.id, 'stanza-9');
    const typedNo = sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: other, text: 'না', quotedStanzaId: 'stanza-9',
    });
    assert.ok(typedNo, 'টাইপ করা "না" কাজ করে');
    assert.equal(typedNo.confirmed, false, 'না = decline');
    assert.equal(typedNo.entry.id, eB.id);

    // (4) মেয়াদ শেষ
    const e3 = sizeConfirmStore.registerConfirm({
        chatJid: chat, senderJid: asker, kind: 'sgit', sizeBytes: 150000000,
        source: 'GitHub', label: 'y', resume: { kind: 'sgit' },
    });
    e3.expiresAt = Date.now() - 1;
    assert.equal(sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: asker, text: `.sizeconfirm yes ${e3.id}`,
    }), null, 'মেয়াদ শেষ ask-এ null');
    sizeConfirmStore.resetForTests();
});

test('A5/G2: parseConfirmButton / parseConfirmText — শুধু ঠিক ফরম্যাট', () => {
    assert.deepEqual(sizeConfirmStore.parseConfirmButton('.sizeconfirm yes abc12345'), { answer: 'yes', askId: 'abc12345' });
    assert.deepEqual(sizeConfirmStore.parseConfirmButton('.sizeconfirm no abc12345'), { answer: 'no', askId: 'abc12345' });
    assert.equal(sizeConfirmStore.parseConfirmButton('.sizeconfirm yes xyz'), null, '8-hex নয় → null');
    assert.equal(sizeConfirmStore.parseConfirmButton('হ্যাঁ'), null, 'টাইপ করা হ্যাঁ বাটন নয়');
    assert.equal(sizeConfirmStore.parseConfirmText('হ্যাঁ'), 'yes');
    assert.equal(sizeConfirmStore.parseConfirmText('হ্যা'), 'yes');
    assert.equal(sizeConfirmStore.parseConfirmText('yes'), 'yes');
    assert.equal(sizeConfirmStore.parseConfirmText('না'), 'no');
    assert.equal(sizeConfirmStore.parseConfirmText('no'), 'no');
    assert.equal(sizeConfirmStore.parseConfirmText('হ্যাঁ, করো'), null, 'হ্যাঁ-সহ অন্য কথা — ছিনতাই নয়');
    assert.equal(sizeConfirmStore.parseConfirmText('1'), null, '"1" confirm উত্তর নয় (A1.3-র পথ আলাদা)');
});

// ── (c) G2 — sendConfirmCard ────────────────────────────────────────────
test('A5/G2: sendConfirmCard — কার্ড যায়, স্টোরে এন্ট্রি থাকে, stanzaId বাঁধা হয়', async () => {
    sizeConfirmStore.resetForTests();
    const sock = fakeSock();
    sock.user = { id: '111@test' };
    const chat = 'a5-send@test';
    const asker = '111@test';
    const msg = fakeMsg('.apk pubg');
    const err = sizeGate.sizeConfirmError({
        kind: 'apk', label: 'PUBG Mobile', sizeBytes: 200000000, source: 'Aptoide',
        resume: { kind: 'apk', query: 'pubg' },
    });
    const sent = await sizeGate.sendConfirmCard(sock, chat, msg, err);
    assert.ok(sent, 'কার্ড পাঠানো হয়েছে');
    assert.equal(sock.sent.length, 1);
    const card = sock.sent[0].content;
    assert.match(card.text, /একশো এমবির বেশি সাইজ/);
    assert.match(card.text, /200\.0 MB/);
    assert.equal(card.buttons.length, 2);
    assert.equal(sent.id, card.buttons[0].id.split(' ')[2], 'বাটন id-তে একই askId');
    assert.equal(sent.stanzaId, 'k-1', 'পাঠানো মেসেজের stanzaId বাঁধা হয়েছে');
    // স্টোরে এন্ট্রি আছে — হ্যাঁ-ট্যাপে consume হবে
    const hit = sizeConfirmStore.consumeConfirm({
        chatJid: chat, senderJid: asker, text: card.buttons[0].id,
    });
    assert.ok(hit && hit.confirmed, 'পাঠানো কার্ডের হ্যাঁ-ট্যাপ consume হয়');
    sizeConfirmStore.resetForTests();
});

// ── (f) G5/G6 — drift / mismatch / re-encode ────────────────────────────
test('A5/G6: checkDrift — 10% সীমা (10% ঠিক, 10%+ থামা)', () => {
    assert.equal(sizeGate.checkDrift({ received: 1000000, expected: 1000000 }), null);
    assert.equal(sizeGate.checkDrift({ received: 1100000, expected: 1000000 }), null, 'ঠিক 10% — সহনশীল');
    assert.ok(sizeGate.checkDrift({ received: 1100001, expected: 1000000 }), '10%+ → SIZE_DRIFT');
    assert.equal(sizeGate.checkDrift({ received: 1100001, expected: 1000000 }).code, 'SIZE_DRIFT');
    assert.equal(sizeGate.checkDrift({ received: 900000, expected: 1000000 }), null, 'কম আসা drift নয়');
    assert.equal(sizeGate.checkDrift({ received: 5000000, expected: 0 }), null, 'expected 0 হলে drift চেক নয় (unknown-cap-এর কাজ)');
});

test('A5/G5: checkDeclaredVsActual — 2×+ মিল না হলে থামা (Free Fire: 163.4MB বনাম 14.4MB)', () => {
    const m = sizeGate.checkDeclaredVsActual({ declared: 163400000, actual: 14431726 });
    assert.ok(m, '11× পার্থক্য → SIZE_MISMATCH');
    assert.equal(m.code, 'SIZE_MISMATCH');
    assert.ok(m.ratio > 11, 'ratio ~11.3');
    assert.equal(sizeGate.checkDeclaredVsActual({ declared: 15000000, actual: 14431726 }), null, '4% পার্থক্য — ঠিক আছে');
    assert.equal(sizeGate.checkDeclaredVsActual({ declared: 163400000, actual: 90000000 }), null, '1.8× — সীমার ভেতরে');
    assert.ok(sizeGate.checkDeclaredVsActual({ declared: 163400000, actual: 80000000 }), '2.04× → মিল নেই');
    assert.equal(sizeGate.checkDeclaredVsActual({ declared: 0, actual: 14431726 }), null, 'declared 0 হলে চেক নয়');
});

test('A5/G3: checkReencodeGrowth — আউটপুট 2×+ বড় হলে আসল ফাইল রাখা', () => {
    const g = sizeGate.checkReencodeGrowth({ beforeBytes: 15600000, afterBytes: 54443265 });
    assert.ok(g, '15.6MB → 54.4MB = 3.5× → বেড়েছে');
    assert.equal(g.grew2x, true);
    assert.equal(g.ratio, 3.5, 'ratio ~3.5 (1 দশমিকে রাউন্ড)');
    assert.equal(sizeGate.checkReencodeGrowth({ beforeBytes: 15600000, afterBytes: 16000000 }).grew2x, false, 'সামান্য বৃদ্ধি ঠিক আছে');
    assert.equal(sizeGate.checkReencodeGrowth({ beforeBytes: 15600000, afterBytes: 10000000 }).grew2x, false, 'ছোট হওয়া ঠিক আছে');
});

// ── (d) G3 — video ceiling / trustLabel ─────────────────────────────────
test('A5/G3: videoBitrateCeilingKbps — 360p ≤ 800kbps', () => {
    assert.equal(sizeGate.videoBitrateCeilingKbps('360p'), 800);
    assert.equal(sizeGate.videoBitrateCeilingKbps('480p'), 1200);
    assert.equal(sizeGate.videoBitrateCeilingKbps('720p'), 2500);
    assert.equal(sizeGate.videoBitrateCeilingKbps('1080p'), 4500);
    assert.equal(sizeGate.videoBitrateCeilingKbps('garbage'), 2500, 'অচেনা কোয়ালিটি → 720p ডিফল্ট');
});

test('A5/G4: trustLabel — VERIFIED শুধু আসল চেক হলে, নইলে "যাচাই হয়নি"', () => {
    assert.equal(sizeGate.trustLabel({ version: '1.132.1', splitChecked: true, source: 'APKPure' }), 'Verified');
    assert.equal(sizeGate.trustLabel({ version: '1.132.1', splitChecked: false, source: 'APKPure' }), 'APKPure • যাচাই হয়নি');
    assert.equal(sizeGate.trustLabel({ version: '', splitChecked: true, source: 'APKPure' }), 'APKPure • যাচাই হয়নি', 'ভার্সন ছাড়া VERIFIED নয়');
    assert.equal(sizeGate.trustLabel({ version: '', splitChecked: false, source: 'Aptoide' }), 'Aptoide • যাচাই হয়নি');
    assert.equal(sizeGate.trustLabel({ version: '2.0', splitChecked: true }), 'Verified');
});

// ── (e) G4 — APK card ───────────────────────────────────────────────────
test('A5/G4: buildApkCard — হেডারে VERIFIED নেই, ভার্সন অজানা ছাপা হয়, আসল ফাইলনাম ছাপা হয়', () => {
    const card = mediaCardBuilder.buildApkCard({
        name: 'Free Fire', version: '', sizeText: '14.4 MB', source: 'APKPure',
        trusted: sizeGate.trustLabel({ version: '', splitChecked: false, source: 'APKPure' }),
        fileName: 'Free Fire: Storm Arena_1.132.1_APKPure.apk',
    });
    assert.doesNotMatch(card, /VERIFIED APK/, 'হেডারে VERIFIED APK নেই');
    assert.match(card, /✦ PRIME APP HUB/, 'হেডার শুধু PRIME APP HUB');
    assert.match(card, /\(ভার্সন অজানা\)/, 'ভার্সন না থাকলে "ভার্সন অজানা"');
    assert.match(card, /APKPure • যাচাই হয়নি/, 'সৎ লেবেল');
    assert.match(card, /Free Fire: Storm Arena_1\.132\.1_APKPure\.apk/, 'আসল ফাইলনাম ছাপা হয় — "Free Fire" আর Storm Arena লুকাতে পারে না');
    assert.match(card, /14\.4 MB/, 'decimal সাইজ');
});

test('A5/G4: buildApkCard — আসল ভার্সন + split-check হলে Verified', () => {
    const card = mediaCardBuilder.buildApkCard({
        name: 'WhatsApp', version: '2.25.1', size: 50000000, source: 'Aptoide',
        trusted: sizeGate.trustLabel({ version: '2.25.1', splitChecked: true, source: 'Aptoide' }),
    });
    assert.match(card, /2\.25\.1/);
    assert.match(card, /Verified/);
    assert.doesNotMatch(card, /যাচাই হয়নি/);
});

// ── (f) G6 — downloadApk in-stream drift / unknown-cap (REAL engine) ────
function pkBuffer(n) {
    const buf = Buffer.alloc(n);
    buf.write('PK\x03\x04', 0, 'ascii');
    return buf;
}
function mockHttpGetWithData(buffer) {
    return async () => ({
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
        data: Readable.from([buffer]),
    });
}

test('A5/G6: downloadApk — expected-এর 20% বেশি এলে SIZE_DRIFT (দেরিতে নয়, স্ট্রিমেই)', async () => {
    const r = await apkEngine.downloadApk({
        url: 'https://cdn.example.com/drift.apk',
        fileName: 'drift.apk',
        sizeBytes: 1000000,
        httpGet: mockHttpGetWithData(pkBuffer(1200000)),
    }).catch((e) => e);
    assert.equal(r.code, 'SIZE_DRIFT', '20% বেশি → SIZE_DRIFT');
});

test('A5/G6: downloadApk — সাইজ অজানা (0) হলে 25MB blind ক্যাপ (SIZE_UNKNOWN_CAP)', async () => {
    const r = await apkEngine.downloadApk({
        url: 'https://cdn.example.com/unknown.apk',
        fileName: 'unknown.apk',
        sizeBytes: 0,
        httpGet: mockHttpGetWithData(pkBuffer(30000000)),
    }).catch((e) => e);
    assert.equal(r.code, 'SIZE_UNKNOWN_CAP', '30MB blind স্ট্রিম → ক্যাপে থামা');
});

test('A5/G6: downloadApk — 10%-এর ভেতরে + সাইজ মিললে সফল (control)', async () => {
    const r = await apkEngine.downloadApk({
        url: 'https://cdn.example.com/ok.apk',
        fileName: 'ok.apk',
        sizeBytes: 1000000,
        httpGet: mockHttpGetWithData(pkBuffer(1000000)),
    });
    assert.equal(r.sizeBytes, 1000000, 'সাইজ মেলে');
    assert.ok(fs.existsSync(r.diskPath), 'ফাইল ডিস্কে আছে');
});

test('A5/G6: downloadApk — +5% বেশি (সহনশীলতায়) সফল', async () => {
    const r = await apkEngine.downloadApk({
        url: 'https://cdn.example.com/tol.apk',
        fileName: 'tol.apk',
        sizeBytes: 1000000,
        httpGet: mockHttpGetWithData(pkBuffer(1050000)),
    });
    assert.equal(r.sizeBytes, 1050000, '5% বেশি মেনে নেওয়া হয়');
});

// ── stub setup for sgit/apk (AFTER the real-engine drift tests) ──────────
let sgitCmd = null;
let apkCmd = null;
let githubApk = null;
let preflightBehavior = { sizeBytes: 200000000, ok: true };
let downloadApkStubResult = null;
const STUB_ZIP = path.join(TMP_ROOT, 'stub.zip');
test('A5/setup: sgit/apk স্টাব বসানো (preflight + downloadApk + sourceZipUrl)', () => {
    fs.writeFileSync(STUB_ZIP, Buffer.concat([Buffer.from('PK\x03\x04', 'ascii'), Buffer.from('stub-zip-content')]));
    downloadApkStubResult = { diskPath: STUB_ZIP, sizeBytes: 50000000, durationMs: 1 };
    apkEngine.preflightHead = async () => ({ ...preflightBehavior });
    apkEngine.downloadApk = async () => ({ ...downloadApkStubResult });
    // U16 .apk git LAW (§11) — deliverRepo এখন clone-first; টেস্টে
    // আসল git clone নয় — স্টাব zip-ই "ক্লোন" ফল (no network; আসল
    // clone-এর আচরণ V80_unit16_git_clone.test.js-এ ঢাকা)।
    const gitClone = require('../lib/media/gitClone');
    gitClone.cloneRepoToZip = async () => ({ zipPath: STUB_ZIP, sizeBytes: 50000000, commitSha: 'a5stub0000000', ref: 'master', cloneUrl: 'https://github.com/google/material-design-icons', cleanup: async () => {} });
    githubApk = require('../lib/media/githubApk');
    githubApk.sourceZipUrl = () => 'https://codeload.github.com/google/material-design-icons/zip/refs/heads/master';
    sgitCmd = require('../commands/sgit');
    apkCmd = require('../commands/apk');
    assert.equal(typeof sgitCmd.deliverRepo, 'function');
    assert.equal(typeof apkCmd.deliverApk, 'function');
    assert.equal(typeof sgitCmd.resumeSizeConfirm, 'function', 'sgit-এ resume আছে');
    assert.equal(typeof apkCmd.resumeSizeConfirm, 'function', 'apk-এ resume আছে');
});

// ── (b/c) G1/G2 — sgit deliverRepo confirm ───────────────────────────────
test('A5/G1+G2: .sg 200MB রেপো — ডাউনলোড শুরু হয় না, হ্যাঁ/না কার্ড আসে', async () => {
    preflightBehavior = { sizeBytes: 200000000, ok: true };
    const sock = fakeSock();
    const repo = { owner: 'google', repo: 'material-design-icons', name: 'material-design-icons', defaultBranch: 'master', size: 204800, stars: 54411 };
    const ok = await sgitCmd.deliverRepo(sock, 'a5-sgit@test', fakeMsg('.sg material-design-icons'), repo, { tracker: null });
    assert.equal(ok, false, 'confirm কার্ড পাঠিয়ে false ফেরে (ডাউনলোড নয়)');
    assert.equal(sock.sent.length, 1, 'একটাই মেসেজ — কার্ড');
    assert.match(sock.sent[0].content.text, /একশো এমবির বেশি সাইজ/);
    assert.match(sock.sent[0].content.text, /200\.0 MB/);
    assert.match(sock.sent[0].content.text, /GitHub/);
    assert.equal(sock.sent[0].content.buttons.length, 2, 'হ্যাঁ/না চিপ');
});

test('A5/G1: .sg — HEAD-এ সাইজ না থাকলে repo.size (KB) fallback (এতদিন ফেলে দিত)', async () => {
    preflightBehavior = { sizeBytes: null, ok: true };
    const sock = fakeSock();
    const repo = { owner: 'google', repo: 'material-design-icons', name: 'material-design-icons', defaultBranch: 'master', size: 204800, stars: 54411 };
    const ok = await sgitCmd.deliverRepo(sock, 'a5-sgit2@test', fakeMsg('.sg material-design-icons'), repo, { tracker: null });
    assert.equal(ok, false, 'repo.size 204800KB = 209.7MB → confirm কার্ড');
    assert.match(sock.sent[0].content.text, /209\.7 MB/, 'fallback সাইজ ছাপা হয় (204800KB × 1024)');
});

test('A5/G2: .sg 50MB রেপো — confirm নয়, ডকুমেন্ট যায়', async () => {
    preflightBehavior = { sizeBytes: 50000000, ok: true };
    downloadApkStubResult = { diskPath: STUB_ZIP, sizeBytes: 50000000, durationMs: 1 };
    const sock = fakeSock();
    const repo = { owner: 'google', repo: 'material-design-icons', name: 'material-design-icons', defaultBranch: 'master', size: 48828, stars: 54411 };
    const ok = await sgitCmd.deliverRepo(sock, 'a5-sgit3@test', fakeMsg('.sg material-design-icons'), repo, { tracker: null });
    assert.equal(ok, true, 'ছোট রেপো ডেলিভার হয়');
    assert.ok(sock.sent.some((s) => s.content.document), 'document পাঠানো হয়েছে');
    assert.ok(!sock.sent.some((s) => typeof s.content.text === 'string' && /একশো এমবির বেশি/.test(s.content.text)), 'confirm কার্ড নেই');
});

test('A5/G2: .sg resume — হ্যাঁ-ট্যাপে confirmed=true নিয়ে আবার deliverRepo', async () => {
    preflightBehavior = { sizeBytes: 200000000, ok: true };
    downloadApkStubResult = { diskPath: STUB_ZIP, sizeBytes: 200000000, durationMs: 1 };
    const sock = fakeSock();
    const entry = {
        kind: 'sgit',
        resume: {
            kind: 'sgit',
            repo: {
                owner: 'google', repo: 'material-design-icons', fullName: 'google/material-design-icons',
                defaultBranch: 'master', stars: 54411, size: 204800,
                zipUrl: 'https://codeload.github.com/google/material-design-icons/zip/refs/heads/master', tag: null,
            },
        },
    };
    const ok = await sgitCmd.resumeSizeConfirm(sock, 'a5-sgit4@test', fakeMsg('.sizeconfirm yes abc12345'), entry);
    assert.equal(ok, true, 'resume-এ ডেলিভার হয় (confirm বাইপাস)');
    assert.ok(sock.sent.some((s) => s.content.document), 'resume-এ document যায়');
});

// ── (c/d/e) G2/G3/G4/G5 — apk deliverApk ────────────────────────────────
test('A5/G5: .apk — Aptoide 163.4MB বনাম APKPure 14.4MB (11×) → সৎ থামা, ডাউনলোড নয়', async () => {
    preflightBehavior = { sizeBytes: 14431726, ok: true };
    const sock = fakeSock();
    const apk = {
        name: 'Free Fire', package: 'com.dts.freefireth', version: '', size: 0,
        url: 'https://example.com/freefire.apk', source: 'apkpure',
        filename: 'Free Fire: Storm Arena_1.132.1_APKPure.apk', aptoideSize: 163400000,
    };
    const ok = await apkCmd.deliverApk(sock, 'a5-apk@test', fakeMsg('.apk free fire'), apk, { tracker: null });
    assert.equal(ok, false, 'mismatch-এ ডাউনলোড নয়');
    const texts = sock.sent.map((s) => s.content.text || '').join('\n');
    assert.match(texts, /সাইজে মিলছে না/, 'সৎ mismatch বার্তা');
    assert.ok(!sock.sent.some((s) => s.content.document), 'document যায়নি');
});

test('A5/G2: .apk 200MB — confirm কার্ড, ডাউনলোড নয়', async () => {
    preflightBehavior = { sizeBytes: 200000000, ok: true };
    const sock = fakeSock();
    const apk = {
        name: 'PUBG Mobile', package: 'com.tencent.ig', version: '4.7.0', size: 0,
        url: 'https://example.com/pubg.apk', source: 'aptoide', aptoideSize: 200000000,
    };
    const ok = await apkCmd.deliverApk(sock, 'a5-apk2@test', fakeMsg('.apk pubg'), apk, { tracker: null });
    assert.equal(ok, false, 'confirm কার্ড পাঠিয়ে false');
    assert.match(sock.sent[0].content.text, /একশো এমবির বেশি সাইজ/);
    assert.match(sock.sent[0].content.text, /200\.0 MB/);
    assert.equal(sock.sent[0].content.buttons.length, 2);
});

test('A5/G3+G4: .apk 50MB, ভার্সন নেই — document যায়, কার্ডে "ভার্সন অজানা" + "যাচাই হয়নি" + আসল ফাইলনাম', async () => {
    preflightBehavior = { sizeBytes: 50000000, ok: true };
    downloadApkStubResult = { diskPath: STUB_ZIP, sizeBytes: 50000000, durationMs: 1 };
    const sock = fakeSock();
    const apk = {
        name: 'Free Fire', package: 'com.dts.freefireth', version: '', size: 0,
        url: 'https://example.com/freefire.apk', source: 'apkpure',
        filename: 'Free Fire: Storm Arena_1.132.1_APKPure.apk', aptoideSize: 50000000,
    };
    const ok = await apkCmd.deliverApk(sock, 'a5-apk3@test', fakeMsg('.apk free fire'), apk, { tracker: null });
    assert.equal(ok, true, 'ছোট APK ডেলিভার হয়');
    const doc = sock.sent.find((s) => s.content.document);
    assert.ok(doc, 'document পাঠানো হয়েছে');
    assert.match(doc.content.caption, /\(ভার্সন অজানা\)/, 'ভার্সন না থাকলে কার্ডে "ভার্সন অজানা"');
    assert.match(doc.content.caption, /যাচাই হয়নি/, 'সৎ লেবেল — VERIFIED নয়');
    assert.doesNotMatch(doc.content.caption, /VERIFIED APK/, 'হেডারে VERIFIED APK নেই');
    assert.match(doc.content.caption, /Free Fire: Storm Arena_1\.132\.1_APKPure\.apk/, 'আসল ফাইলনাম — Storm Arena লুকানো যায় না');
    assert.match(doc.content.fileName || '', /Storm_Arena/, 'পাঠানো ফাইলের নামেও আসল পরিচয়');
});

test('A5/G2: .apk resume — হ্যাঁ-ট্যাপে confirmed=true নিয়ে ডেলিভার', async () => {
    preflightBehavior = { sizeBytes: 200000000, ok: true };
    downloadApkStubResult = { diskPath: STUB_ZIP, sizeBytes: 200000000, durationMs: 1 };
    const sock = fakeSock();
    const entry = {
        kind: 'apk',
        resume: {
            kind: 'apk',
            apk: {
                name: 'PUBG Mobile', package: 'com.tencent.ig', version: '4.7.0',
                size: 0, url: 'https://example.com/pubg.apk', source: 'aptoide',
                filename: 'PUBG_Mobile_4.7.0.apk', aptoideSize: 200000000,
            },
        },
    };
    const ok = await apkCmd.resumeSizeConfirm(sock, 'a5-apk4@test', fakeMsg('.sizeconfirm yes abc12345'), entry);
    assert.equal(ok, true, 'resume-এ ডেলিভার হয়');
    assert.ok(sock.sent.some((s) => s.content.document), 'resume-এ document যায়');
});

// ── (d) G3 — APKPure-direct: version/size/filename + homepage reject ────
test('A5/G3: tryApkpureDirect — version-API থেকে version + filesize + filename', async () => {
    const { tryApkpureDirect } = apkSources._internals;
    const httpGet = async (url) => {
        if (String(url).includes('tapi.pureapk.com')) {
            return {
                status: 200,
                data: {
                    retcode: 0, errmsg: 'success',
                    version_list: [{
                        version: '1.132.1', filesize: 14431726,
                        download_url: 'https://d.apkpure.net/b/APK/com.dts.freefireth?a=1&filename=Free_Fire_Storm_Arena_1.132.1.apk',
                    }],
                },
            };
        }
        throw new Error('unexpected url: ' + url);
    };
    const r = await tryApkpureDirect(httpGet, 'com.dts.freefireth');
    assert.equal(r.ok, 'download');
    assert.equal(r.version, '1.132.1', 'version আর "" নয়');
    assert.equal(r.size, 14431726, 'filesize ফেরে');
    assert.match(r.filename, /Storm_Arena/, 'filename ফেরে');
});

test('A5/G3: tryApkpureDirect — A3-র পর্যবেক্ষণ: whatsapp-এ 302 হোমপেজ → none (ফাইল নয়)', async () => {
    const { tryApkpureDirect } = apkSources._internals;
    const httpGet = async (url) => {
        if (String(url).includes('tapi.pureapk.com')) {
            return { status: 200, data: { retcode: 0, errmsg: 'success', version_list: [] } };
        }
        // d.apkpure.net — A3 (2026-12-03, এই VM): whatsapp → 302 → https://apkpure.com/
        return { status: 302, headers: { location: 'https://apkpure.com/' } };
    };
    const r = await tryApkpureDirect(httpGet, 'com.whatsapp');
    assert.equal(r.ok, 'none', 'হোমপেজ-রিডাইরেক্ট ডাউনলোড নয়');
});

test('A5/G3: tryApkpureDirect — 302 ফাইলের মতো /b/ URL-এ গেলে download', async () => {
    const { tryApkpureDirect } = apkSources._internals;
    const httpGet = async (url) => {
        if (String(url).includes('tapi.pureapk.com')) {
            return { status: 200, data: { retcode: 0, errmsg: 'success', version_list: [] } };
        }
        return { status: 302, headers: { location: 'https://d.apkpure.net/b/APK/com.example.app?version=latest&filename=Example_1.0.apk' } };
    };
    const r = await tryApkpureDirect(httpGet, 'com.example.app');
    assert.equal(r.ok, 'download');
    assert.match(r.filename, /Example_1\.0\.apk/);
});

// ── (c) G2 — video fetchVideo confirm (ffmpeg থাকলে) ─────────────────────
test('A5/G2: .video 200MB — confirm কার্ড-এরর, ফাইল মুছে যায়', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const copy = path.join(TMP_ROOT, 'vid200.mp4');
    fs.copyFileSync(FIXTURE_MP4, copy);
    const deps = {
        ytdlpVideo: async () => ({ kind: 'file', filePath: copy, sizeBytes: 200000000, title: 'Banjaara', duration: 334 }),
    };
    const err = await videoEngine.fetchVideo({
        url: 'https://www.youtube.com/watch?v=TEST200MB', quality: '360p', title: 'Banjaara', deps,
    }).catch((e) => e);
    assert.equal(err.code, 'SIZE_CONFIRM_NEEDED', '200MB ভিডিওতে confirm এরর');
    assert.equal(err.sizeGate.tier, 'confirm');
    assert.equal(err.sizeGate.resume.kind, 'video');
    assert.equal(fs.existsSync(copy), false, 'confirm-এ আংশিক/পূর্ণ ফাইল মুছে যায় (ডিস্কে জমে না)');
});

test('A5/G2: .video confirmed=true — 200MB ভিডিও ডেলিভার হয়', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const copy = path.join(TMP_ROOT, 'vid200c.mp4');
    fs.copyFileSync(FIXTURE_MP4, copy);
    const deps = {
        ytdlpVideo: async () => ({ kind: 'file', filePath: copy, sizeBytes: 200000000, title: 'Banjaara', duration: 334 }),
    };
    const out = await videoEngine.fetchVideo({
        url: 'https://www.youtube.com/watch?v=TEST200MB', quality: '360p', title: 'Banjaara', deps, confirmed: true,
    });
    assert.equal(out.kind, 'video', 'ছোট ফাইল (≤95MB) video-হিসেবে ফেরে');
    assert.ok(fs.existsSync(out.filePath), 'confirmed-এ ফাইল ফেরে');
    try { fs.unlinkSync(out.filePath); } catch {}
});

// ── (d) G3 — audio MAX 128kbps normalize (ffmpeg থাকলে) ──────────────────
test('A5/G3: normalizeAudioBitrate — 329kbps-এর মতো 192kbps → 128kbps-এ নামে', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const r = await audioEngine.normalizeAudioBitrate(FIXTURE_MP3_192, { bitrateKbps: 192 });
    assert.equal(r.transcoded, true, '192 > 128 → ট্রান্সকোড');
    assert.ok(fs.existsSync(r.filePath), 'নরমালাইজড ফাইল আছে');
    assert.ok(r.bitrateKbps > 0 && r.bitrateKbps <= 140, `নতুন bitrate ~128kbps (ফেরা: ${r.bitrateKbps})`);
    assert.ok(fs.statSync(r.filePath).size < fs.statSync(FIXTURE_MP3_192).size, 'ফাইল ছোট হয়েছে');
    try { fs.unlinkSync(r.filePath); } catch {}
});

test('A5/G3: normalizeAudioBitrate — 96kbps (সীমার নিচে) ছোঁয়া হয় না', { skip: false }, async (t) => {
    if (!HAS_FFMPEG) { t.skip('ffmpeg নেই — Railway parity skip'); return; }
    const r = await audioEngine.normalizeAudioBitrate(FIXTURE_MP3_96, { bitrateKbps: 96 });
    assert.equal(r.transcoded, false, '96 ≤ 128 → ট্রান্সকোড নয়');
    assert.equal(r.filePath, FIXTURE_MP3_96, 'আসল ফাইলই ফেরে');
});

test('A5/G3: normalizeAudioBitrate — bitrate অজানা হলে ছোঁয়া হয় না', async () => {
    const r = await audioEngine.normalizeAudioBitrate(FIXTURE_MP3_96 || path.join(TMP_ROOT, 'x.mp3'), { bitrateKbps: 0 });
    assert.equal(r.transcoded, false, 'bitrate 0 → কখনো ট্রান্সকোড নয়');
});

// ── (g) progress — setFinalTotal may decrease (A5) ───────────────────────
test('A5/G0: setFinalTotal — আসল ফাইনাল সাইজই সত্য (কমতে পারে)', async () => {
    const sock = fakeSock();
    const tracker = progressEngine.createProgressTracker(sock, 'a5-prog@test', { title: 'x' });
    await tracker.start('download');
    await tracker.tick(10000000, 35900000);
    assert.equal(tracker.setFinalTotal(121400000), true, 'final total accepted');
    assert.equal(tracker.total, 121400000);
    assert.equal(tracker.setFinalTotal(5000000), true, 'final total কমতে পারে — আসল সাইজই সত্য (54.4MB ভিডিও, প্রগ্রেস বলেছিল 15.6MB)');
    assert.equal(tracker.total, 5000000, 'total আসল ফাইনাল সাইজে নামে');
    assert.equal(tracker.setFinalTotal(0), false, 'zero মোট নয়');
    await tracker.finish();
});

test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});
