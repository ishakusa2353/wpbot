'use strict';
/**
 * Maya v6.0 Unit 6 (§6) — progress state machine + minimal footer:
 *  (1) lib/ui/progressEngine.js — pure core (throttle 2.8s + 5%,
 *      EMA α=0.3, ETA, 10-block bar, 6-step text) + sock tracker
 *      (start / tick / uploading / finish=delete / fail=edit-in-place);
 *  (2) lib/ui/brandFooter.js — ONE shared footer; পুরনো ফুটার
 *      mediaCardBuilder / settings / delivery / origStore / apk-র
 *      fallback ক্যাপশন থেকে গেছে (আনলক ক্যাপশনও নতুন ফুটার নেয় —
 *      v6.0, patches 24/25/26-এর ফুটার-স্পেসিফিকেশন বদলে দেয়);
 *  (3) wiring pins — apk/video/play ট্র্যাকার ব্যবহার করে; ইঞ্জিন
 *      onProgress থ্রেড করে (mocked লোকাল সার্ভার, লাইভ নেট নয়)।
 *
 * Mocked sock/streams + লোকাল HTTP সার্ভার — লাইভ নেটওয়ার্ক নয়।
 * WhatsApp-এ বার + ফুটারের আসল চেহারা Prime-র লাইভ Self-Chat
 * টেস্টে প্রমাণ করতে হবে (VM টেস্ট শুধু টেক্সট/কল যাচাই করে)।
 */
delete process.env.UI_FOOTER_TEXT;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v6u6-test-tmp-'));
const MEDIA_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
process.env.MEDIA_TMP_DIR = MEDIA_DIR;

const {
    MIN_EDIT_INTERVAL_MS,
    MIN_PCT_DELTA,
    fmtSize,
    fmtSpeed,
    formatEta,
    renderBar,
    emaSpeed,
    shouldEdit,
    buildProgressText,
    createProgressTracker,
} = require('../lib/ui/progressEngine');
const brandFooter = require('../lib/ui/brandFooter');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const delivery = require('../lib/vpnUnlock/delivery');
const settings = require('../settings');
const videoEngine = require('../lib/media/videoEngine');
const audioEngine = require('../lib/media/audioEngine');

const CHAT = '8801711111111@s.whatsapp.net';
const FAKE_MP4 = Buffer.alloc(200 * 1024, 0x41);
const FAKE_MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(8192, 0x42)]);

let server = null;
let baseUrl = '';

test.before(async () => {
    server = http.createServer((req, res) => {
        if (req.url === '/video.mp4') {
            res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': FAKE_MP4.length });
            const CH = 25 * 1024;
            let off = 0;
            const pump = () => {
                if (off >= FAKE_MP4.length) return res.end();
                const end = Math.min(off + CH, FAKE_MP4.length);
                res.write(FAKE_MP4.subarray(off, end));
                off = end;
                setImmediate(pump);
            };
            pump();
            return;
        }
        if (req.url === '/audio.mp3') {
            res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': FAKE_MP3.length });
            return res.end(FAKE_MP3);
        }
        res.writeHead(404);
        res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

/** sock.sendMessage-এর কল রেকর্ড করে; edit/delete আলাদা করে চেনা যায়। */
function fakeSock() {
    const calls = [];
    return {
        calls,
        sendMessage: async (_chatId, msg, _opts) => {
            calls.push({ msg });
            if (msg.delete) return {};
            if (msg.edit) return { key: msg.edit };
            return { key: { id: 'new1', remoteJid: _chatId } };
        },
    };
}

// ---------------------------------------------------------------------------
// V6/6.1 — pure core: fmtSize / formatEta / renderBar / emaSpeed / shouldEdit
// ---------------------------------------------------------------------------

test('V6/6.1a: fmtSize decimal SI (apkEngine-এর মতো)', () => {
    assert.equal(fmtSize(0), '0 B');
    assert.equal(fmtSize(500), '500 B');
    assert.equal(fmtSize(2000), '2 KB');
    assert.equal(fmtSize(163400000), '163.4 MB');
    assert.equal(fmtSize(1500000000), '1.50 GB');
    assert.equal(fmtSpeed(1000000), '1.0 MB/s');
    assert.equal(fmtSpeed(0), '0 B/s');
});

test('V6/6.1b: formatEta বাংলা (সেকেন্ড/মিনিট/ঘণ্টা)', () => {
    assert.equal(formatEta(0), '0 সেকেন্ড');
    assert.equal(formatEta(45), '45 সেকেন্ড');
    assert.equal(formatEta(65), '1 মিনিট 5 সেকেন্ড');
    assert.equal(formatEta(120), '2 মিনিট');
    assert.equal(formatEta(3720), '1 ঘণ্টা 2 মিনিট');
});

test('V6/6.1c: renderBar ১০ ব্লক', () => {
    assert.equal(renderBar(0), '[░░░░░░░░░░]');
    assert.equal(renderBar(4), '[░░░░░░░░░░]');
    assert.equal(renderBar(5), '[█░░░░░░░░░]');
    assert.equal(renderBar(50), '[█████░░░░░]');
    assert.equal(renderBar(100), '[██████████]');
    assert.equal(renderBar(150), '[██████████]');
});

test('V6/6.1d: emaSpeed — প্রথম টিক instant, তারপর α=0.3 smoothing', () => {
    assert.equal(emaSpeed(0, 100000, 1000), 100000);
    // instant 200000 → 0.3*200000 + 0.7*100000 = 130000
    assert.equal(emaSpeed(100000, 200000, 1000), 130000);
    assert.equal(emaSpeed(100000, 50000, 0), 100000, 'dt<=0 → আগের মান');
    assert.equal(emaSpeed(100000, -5, 1000), 100000, 'ঋণাত্মক delta → আগের মান');
});

test('V6/6.1e: shouldEdit — ২.৮s AND ৫% গেট; force/১০০% সবসময়', () => {
    assert.equal(MIN_EDIT_INTERVAL_MS, 2800);
    assert.equal(MIN_PCT_DELTA, 5);
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 1000, pct: 50 }), false, '২.৮s-এর ভেতরে নয়');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 3000, pct: 4 }), false, '৫%-এর কম বাড়লে নয়');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 3000, pct: 5 }), true, '২.৮s + ৫% হলে হ্যাঁ');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 90, now: 1000, pct: 100 }), true, '১০০% সবসময়');
    assert.equal(shouldEdit({ lastEditAt: 0, lastPct: 0, now: 1000, pct: 0, force: true }), true, 'force সবসময়');
});

test('V6/6.1f: buildProgressText — ৬ ধাপ, বার + গতি + ETA, কোনো ✅ নেই', () => {
    const t = buildProgressText({
        title: 'Banjaara', step: 'download', pct: 50,
        received: 81700000, total: 163400000, speedBps: 1000000, etaSec: 81.7,
    });
    assert.match(t, /📥 Banjaara/);
    // v7.5 U4 (§3) — ৬ ধাপ: download এখন (3/6), লেবেলে emoji + 'চলছে'।
    assert.match(t, /ধাপ: ⬇ ডাউনলোড চলছে \(3\/6\)/);
    assert.match(t, /\[█████░░░░░\] 50% • 81\.7 MB\/163\.4 MB/);
    assert.match(t, /গতি: 1\.0 MB\/s • বাকি: 1 মিনিট 22 সেকেন্ড/);
    assert.ok(!t.includes('✅'), 'প্রোগ্রেস টেক্সটে আগেভাগের ✅ নেই');
    // অনির্দিষ্ট (মোট সাইজ অজানা — yt-dlp/resolve ধাপ): পালস + বাইট +
    // সময়, বার নয়, কখনো 0 B নয় (v7.5 U4 §3 ZERO `0 B` RULE)।
    const ind = buildProgressText({ title: 'গান', step: 'download', received: 12345678, total: 0, elapsedSec: 45 });
    assert.match(ind, /▱▱▱▰▰▰▰▱▱▱ \*12\.3 MB\* • 45 সেকেন্ড/);
    assert.ok(!ind.includes('['), 'অনির্দিষ্ট অবস্থায় বার নেই');
    assert.ok(!ind.includes('0 B'), 'অনির্দিষ্ট অবস্থায় 0 B নেই');
    assert.ok(!ind.includes('⏳'), 'অনির্দিষ্ট অবস্থায় ⏳ নেই');
    assert.match(buildProgressText({ step: 'search' }), /\(1\/6\)/);
    assert.match(buildProgressText({ step: 'upload', total: 100, received: 100, pct: 100 }), /\(5\/6\)/);
    for (const step of ['search', 'connect', 'download', 'merge', 'upload', 'done']) {
        assert.ok(!buildProgressText({ step, total: 100, received: 50, pct: 50 }).includes('✅'), `${step}: ✅ নেই`);
    }
});

// ---------------------------------------------------------------------------
// V6/6.2 — tracker: handover / throttle / 6 ধাপ / delete / fail
// ---------------------------------------------------------------------------

test('V6/6.2a: tracker — start → tick (থ্রটল) → uploading → finish (delete)', async () => {
    const sock = fakeSock();
    let now = 1000000;
    const tracker = createProgressTracker(sock, CHAT, { title: 'Banjaara', now: () => now });
    assert.equal(tracker.step, 'search');
    const sent = await tracker.start('download');
    assert.ok(sent && sent.key, 'start() নতুন মেসেজ পাঠায়');
    assert.equal(sock.calls.length, 1, 'start-এ ১ কল');
    assert.match(sock.calls[0].msg.text, /📥 Banjaara/);
    assert.equal(tracker.step, 'download');

    // ২.৮s-এর ভেতরে ১০% টিক — এডিট নয় (time gate)।
    await tracker.tick(16340000, 163400000);
    assert.equal(sock.calls.length, 1);
    // ৩s পর ১০% — এডিট (≥৫%)।
    now += 3000;
    await tracker.tick(16340000, 163400000);
    assert.equal(sock.calls.length, 2, '২.৮s + ≥৫% হলে এডিট');
    assert.match(sock.calls[1].msg.text, /10%/);
    // ৩s পর মাত্র ১২% — এডিট নয় (<৫% delta)।
    now += 3000;
    await tracker.tick(19608000, 163400000);
    assert.equal(sock.calls.length, 2);
    // ১০০% — গেট ভেঙে এডিট।
    now += 100;
    await tracker.tick(163400000, 163400000);
    assert.equal(sock.calls.length, 3);
    assert.match(sock.calls[2].msg.text, /100%/);
    assert.match(sock.calls[2].msg.text, /গতি:/, 'টিকে EMA গতি দেখায়');

    // upload-ধাপ: force এডিট (থ্রটল সত্ত্বেও), 'সম্পন্ন!' লেখা নয়।
    await tracker.uploading();
    assert.equal(tracker.step, 'upload');
    assert.equal(sock.calls.length, 4);
    assert.match(sock.calls[3].msg.text, /হোয়াটসঅ্যাপে পাঠানো হচ্ছে \(5\/6\)/);
    assert.ok(!sock.calls[3].msg.text.includes('সম্পন্ন'), 'upload-ধাপে আগেভাগের সাফল্য-দাবি নেই');

    // finish() = মেসেজ মুছে ফেলা; দ্বিতীয়বার no-op।
    assert.equal(await tracker.finish(), true);
    assert.equal(tracker.step, 'done');
    assert.equal(tracker.done, true);
    assert.equal(sock.calls.length, 5);
    assert.deepEqual(sock.calls[4].msg.delete, { id: 'new1', remoteJid: CHAT });
    assert.equal(await tracker.finish(), false);
    assert.equal(sock.calls.length, 5);
});

test('V6/6.2b: tracker — existingKey নিলে নতুন মেসেজ নয়, অ্যানিমেটরেরটাই এডিট', async () => {
    const sock = fakeSock();
    let now = 2000000;
    const tracker = createProgressTracker(sock, CHAT, {
        title: 'গান',
        existingKey: { id: 'anim1', remoteJid: CHAT },
        existingMessage: { key: { id: 'anim1', remoteJid: CHAT } },
        now: () => now,
    });
    const attached = await tracker.start('download');
    assert.deepEqual(attached, { key: { id: 'anim1', remoteJid: CHAT } });
    assert.equal(sock.calls.length, 1, 'attach-এ নতুন send নয়, শুধু edit');
    assert.deepEqual(sock.calls[0].msg.edit, { id: 'anim1', remoteJid: CHAT });
    assert.match(sock.calls[0].msg.text, /📥 গান/);
});

test('V6/6.2c: tracker — fail() এরর edit-in-place; তারপর finish() আর মোছে না', async () => {
    const sock = fakeSock();
    let now = 3000000;
    const tracker = createProgressTracker(sock, CHAT, { title: 'ভিডিও', now: () => now });
    await tracker.start('download');
    now += 5000;
    await tracker.tick(50000000, 100000000);
    assert.equal(sock.calls.length, 2);
    await tracker.fail('❌ ভিডিও ডাউনলোড ব্যর্থ হয়েছে');
    assert.equal(sock.calls.length, 3, 'fail() নতুন মেসেজ নয়, edit-in-place');
    assert.equal(sock.calls[2].msg.text, '❌ ভিডিও ডাউনলোড ব্যর্থ হয়েছে');
    assert.ok(sock.calls[2].msg.edit, 'fail() edit-এ লেখে');
    assert.equal(tracker.done, true);
    assert.equal(await tracker.finish(), false, 'fail()-এর পর finish() আর মোছে না');
    assert.equal(sock.calls.length, 3, 'এরর-টেক্সট থেকে যায়');
});

test('V6/6.2d: tracker — key না থাকলে fail() নতুন মেসেজ পাঠায়; send ব্যর্থ হলেও ক্র্যাশ নয়', async () => {
    const sock = fakeSock();
    const tracker = createProgressTracker(sock, CHAT, { title: 'x' });
    // start() হয়নি — key নেই।
    assert.equal(await tracker.fail('❌ কাজটি সম্পন্ন করা যায়নি।'), true);
    assert.equal(sock.calls.length, 1);
    assert.equal(sock.calls[0].msg.text, '❌ কাজটি সম্পন্ন করা যায়নি।');

    const badSock = { sendMessage: async () => { throw new Error('send down'); } };
    const bad = createProgressTracker(badSock, CHAT, { title: 'y' });
    assert.equal(await bad.start('download'), null, 'send ব্যর্থ হলে null, throw নয়');
    assert.equal(await bad.finish(), false);
    assert.equal(await bad.fail('err'), false);
});

// ---------------------------------------------------------------------------
// V6/6.3 — footer: একটাই সোর্স; পুরনো স্ট্রিং wired পথে নেই
// ---------------------------------------------------------------------------

test('V6/6.3a: brandFooter — একটাই কনস্ট্যান্ট, দুটি রূপ, appendFooter idempotent', () => {
    assert.equal(brandFooter.BRAND_FOOTER, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    assert.equal(brandFooter.BRAND_FOOTER_TEXT, '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_');
    assert.deepEqual(brandFooter.appendFooter(['a']), ['a', '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_']);
    assert.deepEqual(
        brandFooter.appendFooter(['a', '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_']),
        ['a', '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'],
        'ডুপ্লিকেট ফুটার যোগ হয় না'
    );
});

test('V6/6.3b: mediaCardBuilder + settings — একই brandFooter কনস্ট্যান্ট', () => {
    assert.equal(mediaCardBuilder.FOOTER, brandFooter.BRAND_FOOTER_TEXT);
    const card = mediaCardBuilder.buildDirectLinkCard({
        header: '📱 PRIME APP HUB', title: 'Test App',
        detailLines: ['সাইজ: 10 MB'], downloadUrl: 'https://example.com/app.apk',
    });
    assert.ok(card.includes(brandFooter.BRAND_FOOTER_TEXT), 'ডাইরেক্ট-লিংক কার্ডে নতুন ফুটার');
    assert.ok(!card.includes('Maya v1.0.0 ULTRA'), 'কার্ডে পুরনো ফুটার নেই');
    // settings default (UI_FOOTER_TEXT সেট নেই) = ইন্টারঅ্যাক্টিভ রূপ।
    assert.equal(String(settings.maya?.ui?.footerText || ''), brandFooter.BRAND_FOOTER);
});

test('V6/6.3c: unlock ক্যাপশন — শেষ লাইন নতুন ফুটার (v6.0, পুরনো স্পেস বদলে দেয়)', () => {
    const fail = delivery.buildFailCaption({ fileName: 'test.dark', protocolName: 'VLESS', reason: 'কারণ', passwordLocked: false });
    assert.equal(fail.split('\n').length, 5);
    assert.equal(fail.split('\n')[4], brandFooter.BRAND_FOOTER_TEXT);
    const delivered = delivery.buildDeliveredCaption(
        { protocolName: 'VLESS', confidence: 'high', outBuffer: Buffer.alloc(2048), outExt: '.dark' },
        'unlocked.dark'
    );
    assert.equal(delivered.split('\n').length, 6);
    assert.equal(delivered.split('\n')[5], brandFooter.BRAND_FOOTER_TEXT);
    const unlocked = delivery.buildUnlockedCaption(
        { protocolName: 'VLESS', confidence: 'high', removedLocks: [{ kind: 'encryption' }], outExt: '.dark' },
        'unlocked.dark'
    );
    assert.equal(unlocked.split('\n').length, 6);
    assert.equal(unlocked.split('\n')[5], brandFooter.BRAND_FOOTER_TEXT);
    for (const caption of [fail, delivered, unlocked]) {
        assert.ok(!caption.includes('powered by PRIME MONIR'), 'আনলক ক্যাপশনে পুরনো ফুটার নেই');
    }
});

test('V6/6.3d: grep-guard — পুরনো ফুটার স্ট্রিং wired ফাইলে নেই', () => {
    const wired = [
        'lib/ui/mediaCardBuilder.js', 'lib/ui/brandFooter.js',
        'lib/vpnUnlock/delivery.js', 'lib/origStore.js',
        'settings.js', 'commands/apk.js', 'commands/video.js', 'commands/play.js',
    ];
    for (const rel of wired) {
        const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(!src.includes('⚡ PRIME MONIR • Maya v1.0.0 ULTRA'), `${rel}: পুরনো ⚡ ফুটার`);
        assert.ok(!src.includes('powered by PRIME MONIR'), `${rel}: পুরনো ছোট হাতের ফুটার`);
        assert.ok(!src.includes('Powered by PRIME MONIR'), `${rel}: পুরনো বড় হাতের ফুটার`);
    }
    // origStore FOOTER এখন brandFooter থেকে আসে।
    const origSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'origStore.js'), 'utf8');
    assert.match(origSrc, /const FOOTER = BRAND_FOOTER;/);
});

// ---------------------------------------------------------------------------
// V6/6.4 — wiring: কমান্ড → ট্র্যাকার → ইঞ্জিন onProgress
// ---------------------------------------------------------------------------

test('V6/6.4a: downloadVideoToDisk/downloadAudioToDisk — onProgress টিক + শেষ টিক', async () => {
    const vTicks = [];
    const vdl = await videoEngine.downloadVideoToDisk(`${baseUrl}/video.mp4`, {
        onProgress: (r, t) => { vTicks.push([r, t]); },
    });
    try {
        assert.equal(vdl.sizeBytes, FAKE_MP4.length);
        assert.ok(vTicks.length >= 2, `ভিডিও টিক ≥২ (পেলাম ${vTicks.length})`);
        assert.deepEqual(vTicks[vTicks.length - 1], [FAKE_MP4.length, FAKE_MP4.length], 'শেষ টিক ১০০%');
        assert.ok(vTicks.every(([, t]) => t === FAKE_MP4.length), 'সব টিকে total = content-length');
    } finally {
        try { fs.unlinkSync(vdl.filePath); } catch {}
    }

    const aTicks = [];
    const adl = await audioEngine.downloadAudioToDisk(`${baseUrl}/audio.mp3`, {
        onProgress: (r, t) => { aTicks.push([r, t]); },
    });
    try {
        assert.equal(adl.sizeBytes, FAKE_MP3.length);
        assert.ok(aTicks.length >= 2, `অডিও টিক ≥২ (পেলাম ${aTicks.length})`);
        assert.deepEqual(aTicks[aTicks.length - 1], [FAKE_MP3.length, FAKE_MP3.length], 'শেষ টিক ১০০%');
    } finally {
        try { fs.unlinkSync(adl.filePath); } catch {}
    }
});

test('V6/6.4b: wiring pins — কমান্ড ট্র্যাকার ব্যবহার করে, ইঞ্জিন onProgress থ্রেড করে', () => {
    const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const apk = read('commands/apk.js');
    assert.match(apk, /createProgressTracker/);
    assert.match(apk, /tracker\.tick\(received, total\)/);
    assert.match(apk, /tracker\.uploading\(\)/);
    assert.match(apk, /tracker\.finish\(\)/);
    assert.match(apk, /tracker\.fail\(/);
    assert.match(apk, /BRAND_FOOTER_TEXT/);
    const video = read('commands/video.js');
    assert.match(video, /createProgressTracker/);
    assert.match(video, /onProgress: tracker \?/);
    assert.match(video, /tracker\.uploading\(\)/);
    assert.match(video, /tracker\.finish\(\)/);
    const play = read('commands/play.js');
    assert.match(play, /createProgressTracker/);
    assert.match(play, /onProgress: tracker \?/);
    assert.match(play, /tracker\.setStep\('download'\)/);
    assert.match(play, /tracker\.finish\(\)/);
    const ve = read('lib/media/videoEngine.js');
    assert.match(ve, /onProgress = null/);
    assert.match(ve, /downloadVideoToDisk\(dlUrl, \{ signal: jobSignal, lease, onProgress, declaredSizeBytes \}\)/, 'v8.0 U16 A5 (G5): declared-size হেডার-চেকের জন্য থ্রেড করা হয়');
    const ae = read('lib/media/audioEngine.js');
    assert.match(ae, /onProgress = null/);
    assert.match(ae, /downloadAudioToDisk\(result\.url, \{ title, signal: jobSignal, lease, onProgress \}\)/);
});
