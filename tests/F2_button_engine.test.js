'use strict';
/**
 * Maya U2-F2 — buttonEngine মাইগ্রেশন (plan §3.3 F2, U2-Q1 Prime-অনুমোদিত)
 *   (1) getVerifiedQuote সরানো — quote শুধু আসল message থেকে realQuote();
 *       24টি useVerifiedQuote সাইট এই ফাইলের ভেতর দিয়ে যায় (caller-ফাইল
 *       ছোঁয়া হয়নি) — 22টিতে আসল `quoted` আছে, 2টিতে নেই (plain send)।
 *   (2) buildRichAdReply একমাত্র canonical পথ — formatter.adReply()।
 *   (3) sendInteractiveCard / sendCarouselCard fallback try/catch —
 *       ব্যর্থ হলে plain text, কখনো throw নয়, report()/execMod নয়।
 *   (4) Composition-ক্রম অপরিবর্তিত (sanitizer send-এর ঠিক আগে)।
 *
 * আসল lib/buttonEngine.js require করা হয় (S9-প্যাটার্ন — require নিরাপদ;
 * Baileys/sharp অনুপস্থিত থাকলে lazy-require নীরবে খালি হয়, বট বুট হয় না)।
 * সব fixture স্পষ্টভাবে ভুয়া (fake- উপসর্গযুক্ত JID/টেক্সট — কোনো আসল
 * নম্বর/চাবি নয়); thumbnail শুধু magic-byte হেডার + শূন্য-বাইট।
 * Run: node tests/F2_button_engine.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'buttonEngine.js'), 'utf8');
const be = require(path.join(APP_ROOT, 'lib', 'buttonEngine'));
const formatter = require(path.join(APP_ROOT, 'lib', 'mayaFormatter'));

// কমেন্ট-লাইন বাদ দিয়ে কোড-লাইন: trimmed লাইন //, *, /* দিয়ে শুরু হলে কমেন্ট।
function codeLines(src) {
    return src.split('\n').filter((l) => {
        const t = l.trim();
        return t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    });
}
const CODE = codeLines(SRC);
function codeHas(substr) { return CODE.some((l) => l.includes(substr)); }
function codeCount(substr) { return CODE.filter((l) => l.includes(substr)).length; }

// ---------------------------------------------------------------------------
// A. সোর্স-স্তর — synthetic quote / দ্বিতীয় বিল্ডার / fallback-গার্ড
// ---------------------------------------------------------------------------

test('A1: getVerifiedQuote-এর শূন্য call site — ফাংশন, কল, export সব সরানো', () => {
    assert.equal(codeCount('getVerifiedQuote('), 0, 'কোনো getVerifiedQuote( কল থাকবে না');
    assert.equal(codeCount('getVerifiedQuote,'), 0, 'export-এ getVerifiedQuote থাকবে না');
    assert.equal('getVerifiedQuote' in be, false, 'export-এ getVerifiedQuote নেই');
    // নামটি শুধু F2-অপসারণ-কমেন্টে (1 বার) থাকতে পারে — কোডে নয়।
    assert.equal((SRC.match(/getVerifiedQuote/g) || []).length, 1, 'নাম শুধু অপসারণ-কমেন্টে');
    // synthetic-quote-এর চিহ্ন কোডে নেই (কমেন্টে উল্লেখ ছাড়া)।
    assert.equal(codeHas("status@broadcast'"), false);
    assert.equal(codeHas("0@s.whatsapp.net'"), false);
    assert.equal(codeHas('contactMessage'), false, 'vCard-quote-গঠন কোডে নেই');
});

test('A2: realQuote() দুই send-পথেই — migrate করা সাইট-পরিবার (card + carousel)', () => {
    assert.equal(codeCount('= resolveRealQuote(quoted)'), 2, 'card + carousel — ঠিক 2টি quote-সাইট');
    assert.equal(codeCount('function resolveRealQuote'), 1);
    assert.equal(codeCount("require('./mayaFormatter')"), 1, 'formatter একবার lazy-require');
    // relay-পথেও একই quoteObj (plain হলে undefined) — দুই generateWAMessageFromContent কল।
    assert.equal(codeCount('quoted: quoteObj || undefined'), 2);
    // fallback-পথেও একই quoteObj।
    assert.equal(codeCount('quoteObj ? { quoted: quoteObj } : {}'), 2);
});

test('A3: একটাই adReply বিল্ডার — buildRichAdReply formatter.adReply() দিয়ে যায়', () => {
    assert.equal(codeCount('function buildRichAdReply'), 1, 'একটাই বিল্ডার-ফাংশন');
    assert.equal(codeHas('mayaFormatter?.adReply'), true, 'canonical formatter.adReply() ব্যবহৃত');
    assert.equal(codeCount('adReply'), 1, 'adReply রেফারেন্স একটাই (wrapper-এর ভেতরে)');
    // externalAdReply-অবজেক্ট কোডে একটাই জায়গায় (wrapper-এর return)।
    assert.equal(codeCount('externalAdReply'), 1);
    assert.ok(codeHas('out.contextInfo.externalAdReply'), 'return formatter-এর validated অবজেক্টই');
    // thumbnailUrl কোডে নেই (শুধু কমেন্টে নিষেধাজ্ঞা-উল্লেখ)।
    assert.equal(codeCount('thumbnailUrl'), 0, 'thumbnailUrl কোডে নিষিদ্ধ');
    // পুরোনো নিজস্ব ad-গঠন নেই: mediaType/showAdAttribution হাতে বানানো নয়।
    assert.equal(codeHas('showAdAttribution'), false);
    assert.equal(codeHas('renderLargerThumbnail: Boolean'), false, 'renderLargerThumbnail আর হাতে সেট হয় না');
});

test('A4: useVerifiedQuote কোডে আর পড়া হয় না (শুধু deprecated-কমেন্টে)', () => {
    assert.equal(codeCount('useVerifiedQuote'), 0, 'flag কোডে পড়া হয় না');
    assert.equal(codeHas('wantVerifiedQuote'), false);
    assert.equal(codeHas('useVerifiedQuote !== false'), false);
    // settings-ফ্ল্যাগ settings.js-এ থাকলেও buttonEngine আর তা quote-সিদ্ধান্তে পড়ে না।
});

test('A5: fallback try/catch আছে + report()/execMod নেই (send-loop নিরাপত্তা)', () => {
    assert.equal(codeCount('Interactive fallback failed'), 1, 'card fallback catch-লগ');
    assert.equal(codeCount('Carousel fallback failed'), 1, 'carousel fallback catch-লগ');
    assert.equal(codeCount("sock.sendMessage(chatId, { text: plainText })"), 1, 'last-resort plain text');
    assert.equal(codeCount("sock.sendMessage(chatId, { text: fallbackText })"), 1, 'carousel last-resort plain text');
    assert.equal(codeHas('report('), false, 'fallback-পথে report() নেই');
    assert.equal(codeHas('execMod'), false, 'fallback-পথে execMod নেই');
});

test('A6: composition-ক্রম অপরিবর্তিত — sanitizer (balance) send-এর ঠিক আগে', () => {
    // card: body/footer balance → relay; fallbackText balance → sendMessage।
    const cardBalance = SRC.indexOf("balanceWhatsAppMarkdownSafe(body)");
    const cardRelay = SRC.indexOf('sock.relayMessage', cardBalance);
    assert.ok(cardBalance > 0 && cardRelay > cardBalance, 'card: balance → relay ক্রম');
    const fbBalance = SRC.indexOf('balanceWhatsAppMarkdownSafe(buildFallbackText');
    const fbSend = SRC.indexOf('sock.sendMessage(chatId, payload', fbBalance);
    assert.ok(fbBalance > 0 && fbSend > fbBalance, 'fallback: balance → send ক্রম');
    // Read More buttonEngine-এ বসানো হয় না (help.js-এর কাজ) — এখানে READ_MORE
    // শুধু export হয়, compose-এ ঢোকানো হয় না।
    assert.equal(codeHas('READ_MORE +'), false);
    assert.equal(codeHas('READ_MORE)'), false);
});

test('A7: এই ফাইলে বাইরের ব্র্যান্ড-নাম নেই; export-তালিকা অপরিবর্তিত (অপসারিত quote-ফাংশন ছাড়া)', () => {
    assert.equal(SRC.includes('Mahiru'), false, 'Mahiru ব্র্যান্ড এই ফাইলে নেই');
    for (const name of ['sendInteractiveCard', 'sendCarouselCard', 'buildRichAdReply',
        'extractInteractiveCommand', 'buildInfoFrame', 'getCachedThumbnail']) {
        assert.equal(typeof be[name], 'function', 'export আছে: ' + name);
    }
});

// ---------------------------------------------------------------------------
// B. formatter-স্তর — unified path দিয়ে adReply() নিয়ম (F0-টেস্টের উপর ভিত্তি)
// ---------------------------------------------------------------------------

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

const AD_BASE = {
    title: 'মায়া — প্রিমিয়াম সহকারী',
    body: 'Prime Monir-এর অফিসিয়াল বট',
    sourceUrl: 'https://prime-web.netlify.app/'
};

test('B1: allowlist URL + বৈধ thumbnail → canonical adReply (thumbnailUrl নেই)', () => {
    const out = be.buildRichAdReply({ ...AD_BASE, thumbnail: pngThumb(1024) });
    assert.ok(out, 'allowlist-এ adReply হবে');
    const ad = out.externalAdReply;
    assert.equal(ad.sourceUrl, AD_BASE.sourceUrl);
    assert.equal(ad.title, AD_BASE.title);
    assert.equal(ad.body, AD_BASE.body);
    assert.ok(Buffer.isBuffer(ad.thumbnail), 'thumbnail Buffer');
    assert.equal('thumbnailUrl' in ad, false, 'thumbnailUrl কখনো নয়');
    assert.equal(ad.renderLargerThumbnail, false, 'canonical: renderLargerThumbnail false');
});

test('B2: allowlist-বাইরে / http sourceUrl → null (আংশিক adReply নয়)', () => {
    assert.equal(be.buildRichAdReply({ ...AD_BASE, sourceUrl: 'https://example.com/x' }), null);
    assert.equal(be.buildRichAdReply({ ...AD_BASE, sourceUrl: 'http://prime-web.netlify.app/' }), null);
    assert.equal(be.buildRichAdReply({ ...AD_BASE, sourceUrl: '' }), null);
    // Media v5.0 §2 — YouTube watch-URL এখন allowlist-এ (play.js-এর
    // বাস্তব ইনপুট): adReply হয়; string thumbnail আগের মতোই বাদ যায়
    // (thumbnailUrl কখনো নয়), renderLargerThumbnail false।
    const watchOut = be.buildRichAdReply({
        title: 'fake-song-title', body: 'fake-author • 3:21 • fake-bot',
        sourceUrl: 'https://www.youtube.com/watch?v=fake0000000',
        thumbnail: 'https://fake-thumb-host.invalid/fake.jpg',
        renderLargerThumbnail: true
    });
    assert.ok(watchOut, 'watch-URL allowlist-এ (v5.0) — adReply হবে');
    assert.equal(watchOut.externalAdReply.sourceUrl, 'https://www.youtube.com/watch?v=fake0000000');
    assert.equal('thumbnailUrl' in watchOut.externalAdReply, false, 'string থেকে thumbnailUrl নয়');
    assert.equal(watchOut.externalAdReply.renderLargerThumbnail, false);
});

test('B3: string thumbnail (আগের thumbnailUrl-পথ) → URL পাঠানো হয় না', () => {
    const out = be.buildRichAdReply({ ...AD_BASE, thumbnail: 'https://fake-thumb-host.invalid/fake.jpg' });
    assert.ok(out, 'string thumbnail বাদ গিয়ে adReply হবে');
    assert.equal('thumbnailUrl' in out.externalAdReply, false);
    assert.equal('thumbnail' in out.externalAdReply, false, 'string থেকে thumbnail বানানো হয় না');
});

test('B4: explicit thumbnail অবৈধ/বড় হলে null (F0 strict-চুক্তি)', () => {
    const badMagic = Buffer.alloc(1024); // magic-byte নেই
    assert.equal(be.buildRichAdReply({ ...AD_BASE, thumbnail: badMagic }), null);
    assert.equal(be.buildRichAdReply({ ...AD_BASE, thumbnail: jpegThumb(80 * 1024) }), null, '>75KB thumbnail');
    assert.ok(be.buildRichAdReply({ ...AD_BASE, thumbnail: jpegThumb(75 * 1024) }), 'ঠিক 75KB চলে');
});

test('B5: title/body সীমা — 65/85 ছাড়ায় না; খালি sourceUrl হলে null', () => {
    const out = be.buildRichAdReply({ ...AD_BASE, title: 'অ'.repeat(100), body: 'আ'.repeat(100) });
    assert.ok(out);
    assert.equal(formatter.visibleLength(out.externalAdReply.title), 65);
    assert.equal(formatter.visibleLength(out.externalAdReply.body), 85);
    assert.equal(be.buildRichAdReply({ title: 'x', body: 'y', sourceUrl: '' }), null);
});

// ---------------------------------------------------------------------------
// C. মাইগ্রেশন-পরিবার — fake sock দিয়ে quote-প্লাম্বিং (বট বুট হয় না)
// ---------------------------------------------------------------------------

const FAKE_CHAT = 'fake-test-chat@s.whatsapp.net';
const FAKE_GROUP = 'fake-test-group@g.us';

function fakeRealMessage() {
    return {
        key: { remoteJid: FAKE_CHAT, id: 'fake-msg-id-001', fromMe: false, participant: 'fake-test-user@s.whatsapp.net' },
        message: { conversation: 'fake-test-trigger-message' }
    };
}
function fakeSyntheticMessage() {
    return {
        key: { fromMe: false, participant: '0@s.whatsapp.net', remoteJid: 'status@broadcast' },
        message: { contactMessage: { displayName: 'fake-synthetic', vcard: 'fake-vcard' } }
    };
}
function makeSock({ failSend = false } = {}) {
    const calls = [];
    return {
        calls,
        user: { id: 'fake-bot@s.whatsapp.net' },
        // relayMessage নেই (Baileys অনুপস্থিত) — interactive-শাখা স্কিপ হয়ে
        // fallback-পথ চলে; quote-প্লাম্বিং দুই পথেই একই quoteObj ব্যবহার করে।
        sendMessage: async (chatId, payload, options) => {
            calls.push({ chatId, payload, options });
            if (failSend) throw new Error('fake-send-fail');
            return { key: { id: 'fake-sent-id-001' } };
        }
    };
}

test('C1: আসল quoted থাকলে realQuote() যায় (22 সাইটের পরিবার — card)', async () => {
    const sock = makeSock();
    const quoted = fakeRealMessage();
    const sent = await be.sendInteractiveCard(sock, FAKE_CHAT, {
        body: 'fake-card-body', headerTitle: 'fake-header',
        buttons: [{ text: 'fake-btn', id: '.fake' }],
        quoted
    });
    assert.ok(sent, 'fallback send হয়েছে');
    assert.equal(sock.calls.length, 1);
    const opts = sock.calls[0].options;
    assert.ok(opts && opts.quoted, 'quoted পাঠানো হয়েছে');
    assert.equal(opts.quoted.key.remoteJid, FAKE_CHAT, 'আসল remoteJid অপরিবর্তিত');
    assert.equal(opts.quoted.key.id, 'fake-msg-id-001');
    assert.equal(opts.quoted.message.conversation, 'fake-test-trigger-message');
    assert.notEqual(opts.quoted.key.participant, '0@s.whatsapp.net');
    assert.notEqual(opts.quoted.key.remoteJid, 'status@broadcast');
});

test('C2: quoted না থাকলে PLAIN send — quote ছাড়া (2 সাইটের পরিবার: boot/লিংক)', async () => {
    const sock = makeSock();
    const sent = await be.sendInteractiveCard(sock, FAKE_CHAT, {
        body: 'fake-boot-card-body', headerTitle: 'fake-boot-header',
        buttons: [{ text: 'fake-btn', id: '.fake' }]
    });
    assert.ok(sent, 'quoted ছাড়াও মেসেজ গেছে — হারায়নি');
    assert.equal(sock.calls.length, 1);
    assert.deepEqual(sock.calls[0].options, {}, 'options-এ quoted নেই — plain send');
});

test('C3: synthetic-আকৃতির quoted এলেও তা বাদ যায় — কখনো synthetic নয়', async () => {
    const sock = makeSock();
    const sent = await be.sendInteractiveCard(sock, FAKE_CHAT, {
        body: 'fake-card-body', headerTitle: 'fake-header',
        buttons: [{ text: 'fake-btn', id: '.fake' }],
        quoted: fakeSyntheticMessage()
    });
    assert.ok(sent);
    assert.deepEqual(sock.calls[0].options, {}, 'synthetic quote বাদ — plain send');
});

test('C4: send ব্যর্থ হলেও sendInteractiveCard throw করে না — null ফেরত', async () => {
    const sock = makeSock({ failSend: true });
    const sent = await be.sendInteractiveCard(sock, FAKE_CHAT, {
        body: 'fake-card-body', headerTitle: 'fake-header',
        buttons: [{ text: 'fake-btn', id: '.fake' }],
        quoted: fakeRealMessage()
    });
    assert.equal(sent, null, 'throw নয়, null');
    assert.equal(sock.calls.length, 2, 'প্রথম চেষ্টা + last-resort plain text');
    assert.deepEqual(sock.calls[1].payload, { text: sock.calls[1].payload.text }, 'last-resort শুধু text');
});

test('C5: carousel — আসল quoted যায়, না থাকলে plain, ব্যর্থ হলে null', async () => {
    const cards = [{ title: 'fake-item', body: 'fake-item-body', buttons: [] }];
    const sock1 = makeSock();
    await be.sendCarouselCard(sock1, FAKE_CHAT, { body: 'fake-carousel', cards, quoted: fakeRealMessage() });
    assert.equal(sock1.calls.length, 1);
    assert.equal(sock1.calls[0].options.quoted.key.remoteJid, FAKE_CHAT);

    const sock2 = makeSock();
    await be.sendCarouselCard(sock2, FAKE_CHAT, { body: 'fake-carousel', cards });
    assert.deepEqual(sock2.calls[0].options, {}, 'quoted ছাড়া plain send');

    const sock3 = makeSock({ failSend: true });
    const sent = await be.sendCarouselCard(sock3, FAKE_CHAT, { body: 'fake-carousel', cards });
    assert.equal(sent, null, 'carousel fallback-ও throw করে না');
    assert.equal(sock3.calls.length, 2, 'প্রথম চেষ্টা + last-resort');
});

test('C6: useVerifiedQuote: true পাঠালেও synthetic হয় না (deprecated-ফ্ল্যাগ উপেক্ষিত)', async () => {
    const sock = makeSock();
    await be.sendInteractiveCard(sock, FAKE_GROUP, {
        body: 'fake-card-body', headerTitle: 'fake-header',
        buttons: [{ text: 'fake-btn', id: '.fake' }],
        useVerifiedQuote: true
    });
    assert.equal(sock.calls.length, 1);
    assert.deepEqual(sock.calls[0].options, {}, 'flag থাকলেও quoted ছাড়া plain send');
});
