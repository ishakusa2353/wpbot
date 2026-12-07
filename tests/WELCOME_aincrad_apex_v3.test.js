'use strict';
/**
 * MAYA AINCRAD APEX (payload 94, stream 4) — WELCOME test suite v3.
 *
 * §6-এর ৫ গ্রুপ: (১) ব্যানার/স্পিড, (২) মার্কডাউন-কার্ড, (৩) বাটন,
 * (৪) গ্রোথ/অ্যান্টি-চিট, (৫) বার্স্ট/অ্যান্টি-লিংক/অটো-FAQ।
 * stream 7 (ফেজ ৩) — §6: ৫ম বাটন, .grules ট্যাপ-পথ, H-1 গেট,
 * উইকলি রিসেট/চ্যাম্পিয়ন, goodbye, ব্যানার-ডেলিভারি, অ্যান্টি-রেইড,
 * once-only গার্ড, চেকলিস্ট, canonical JID, getGroupTotal, prewarm
 * রিট্রাই, news-ক্যাপ/lastBroadcast, squad-ক্যাপ, "প্রোফাইল সেভ হয়েছে"
 * লেবেল। পুরনো ফেজ ১–২ assert-গুলো ফেজ ৩ আচরণে আপডেট করা হয়েছে
 * (৩ সেকশন/৮ রো ড্রয়ার, ৫ বাটন, RANKS-সিঁড়ির nextRankGoal,
 * ব্যাচ MEMBER #-রেঞ্জ, M-3 যাচাইকৃত-JID বুট-স্ক্যান, L-4 পার-ইউজার
 * কুলডাউন, L-3 "প্রোফাইল সেভ হয়েছে" লেবেল)।
 * আসল নেটওয়ার্ক/WhatsApp সংযোগ নয় — মডিউল-লেভেল ইউনিট + ফেক sock।
 *
 * স্টাব-নিয়ম (J_shotfix_wave4-প্যাটার্ন — require.cache):
 *   - lib/index.js স্টাব: AINCRAD ফিচার/স্ট্রাইক ইন-মেমোরি; আসল
 *     data/userGroupData.json-এ কিছু লেখা হয় না।
 *   - lib/buttonEngine.js স্টাব: sendInteractiveCard কল ক্যাপচার করে,
 *     আসল রিলে হয় না। আসল normalizeNativeButtons / sendInteractiveCard
 *     স্টাব বসানোর আগেই ধরে রাখা হয় (ফলব্যাক-পরীক্ষার জন্য)।
 *   - lib/isAdmin.js + lib/isOwner.js স্টাব: সবাই নন-অ্যাডমিন/নন-ওনার।
 * growthEngine-এর স্টোর tmp-ফাইলে যায় (AINCRAD_GROWTH_DATA_FILE)।
 * সব ফিক্সচার স্পষ্টভাবে ভুয়া (880100000000x নম্বর, 1203630…@g.us)।
 *
 * Run: node tests/WELCOME_aincrad_apex_v3.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

// growthEngine-এর স্টোর tmp-তে — require-এর আগেই env বসাতে হবে।
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aincrad-apex-v3-'));
process.env.AINCRAD_GROWTH_DATA_FILE = path.join(TMP_DIR, 'growth.json');
// aincradnews-এর lastBroadcast-স্টোরও tmp-তে (নইলে আসল data/-তে লিখত)।
process.env.AINCRAD_NEWS_DATA_FILE = path.join(TMP_DIR, 'news.json');

const VERIFIED_CODE = 'C3wJph9WCIa9FL1CTqMo1n';
const GROUP = '120363011111111101@g.us';
const HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const FOOTER = '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ';

// --- আসল buttonEngine আগেই ধরো (স্টাব বসানোর আগে) -------------------------
const realButtonEngine = require(path.join(APP_ROOT, 'lib', 'buttonEngine'));
const { normalizeNativeButtons, getOrUploadImageHeader, encodeBufferToJpegNative } = realButtonEngine;
const realSendInteractiveCard = realButtonEngine.sendInteractiveCard;
const sharp = require('sharp');

// --- require.cache স্টাব (J_wave4-প্যাটার্ন) ---------------------------------
const features = new Map(); // `${gid}:${feature}` -> true
const strikes = new Map(); // `${gid}:${uid}` -> count
function setFeatures(gid, obj) {
    for (const [k, v] of Object.entries(obj)) features.set(`${gid}:${k}`, v === true);
}
const indexStub = {
    isAincradFeatureOn: (gid, f) => features.get(`${gid}:${f}`) === true,
    setAincradFeature: async (gid, f, v) => { features.set(`${gid}:${f}`, v === true); return true; },
    setAincradFeatures: async (gid, obj) => { setFeatures(gid, obj || {}); return true; },
    isAincradAutoEnableBlocked: () => false,
    isWelcomeOn: async () => false,
    addWelcome: async () => true,
    delWelcome: async () => true,
    getAincradStrike: (gid, uid) => strikes.get(`${gid}:${uid}`) || 0,
    incrementAincradStrike: async (gid, uid) => {
        const n = (strikes.get(`${gid}:${uid}`) || 0) + 1;
        strikes.set(`${gid}:${uid}`, n);
        return n;
    },
    resetAincradStrike: async (gid, uid) => { strikes.delete(`${gid}:${uid}`); return true; },
    isSudo: async () => false
};
function stubModule(relPath, exportsObj) {
    const resolved = require.resolve(path.join(APP_ROOT, relPath));
    require.cache[resolved] = {
        id: resolved, filename: resolved, loaded: true, exports: exportsObj, children: []
    };
}
stubModule('lib/index.js', indexStub);
// isAdmin স্টাব — শুধু ফেক-অ্যাডমিন (0009, fake groupMetadata-তেও
// admin) সেন্ডার-অ্যাডমিন; বাকিরা নন-অ্যাডমিন। বট-অ্যাডমিন true ধরা হয়
// (H-1 পজিটিভ-কন্ট্রোলের জন্য requireGroupAdmin-এর isBotAdmin শর্ত
// মেটাতে; নন-অ্যাডমিন তবুও isSenderAdmin=false-এ আটকায়)।
const ADMIN_JID = '8801000000009@s.whatsapp.net';
stubModule('lib/isAdmin.js', async (sock, chatId, sender) => ({
    isSenderAdmin: sender === ADMIN_JID, isBotAdmin: true
}));
stubModule('lib/isOwner.js', async () => false);

const cardCalls = [];
let cardMode = 'ok'; // 'ok' → key ফেরে; 'null' → রিলে-ফেইল সিমুলেশন
const buttonEngineStub = {
    sendInteractiveCard: async (sock, chatId, opts) => {
        cardCalls.push({ sock, chatId, opts });
        if (cardMode === 'null') return null;
        return { key: { id: `fake-card-${cardCalls.length}` } };
    }
};
stubModule('lib/buttonEngine.js', buttonEngineStub);

// --- আসল মডিউল (স্টাবের পরে require) --------------------------------------
const cardGen = require(path.join(APP_ROOT, 'lib', 'group', 'welcomeCardGen'));
const growth = require(path.join(APP_ROOT, 'lib', 'group', 'growthEngine'));
const welcomeHandler = require(path.join(APP_ROOT, 'lib', 'group', 'welcomeHandler'));
const antiLink = require(path.join(APP_ROOT, 'lib', 'group', 'antiLink'));
const autoFaq = require(path.join(APP_ROOT, 'lib', 'group', 'autoFaq'));
const introCmd = require(path.join(APP_ROOT, 'commands', 'intro'));
const squadCmd = require(path.join(APP_ROOT, 'commands', 'squad'));
const topinviteCmd = require(path.join(APP_ROOT, 'commands', 'topinvite'));
const myrankCmd = require(path.join(APP_ROOT, 'commands', 'myrank'));
const aincradnewsCmd = require(path.join(APP_ROOT, 'commands', 'aincradnews'));
const rulesCmd = require(path.join(APP_ROOT, 'commands', 'rules'));
const grulesCmd = require(path.join(APP_ROOT, 'commands', 'grules'));
// commands/welcome.js ফাংশন নয়, অবজেক্ট এক্সপোর্ট করে ({ welcomeCommand, … })।
const { welcomeCommand: welcomeCmd } = require(path.join(APP_ROOT, 'commands', 'welcome'));

// --- ফেক sock ---------------------------------------------------------------
function makeSock(over = {}) {
    const sent = [];
    const sock = {
        user: { id: '8801869332798@s.whatsapp.net' },
        sent,
        groupInviteCode: async () => VERIFIED_CODE,
        groupMetadata: async () => ({
            subject: 'AINCRAD MODE',
            participants: [
                { id: '8801000000001@s.whatsapp.net', admin: null },
                { id: '8801000000002@s.whatsapp.net', admin: null },
                { id: '8801000000003@s.whatsapp.net', admin: null },
                { id: '8801000000004@s.whatsapp.net', admin: null },
                { id: '8801000000009@s.whatsapp.net', admin: 'admin' }
            ]
        }),
        groupFetchAllParticipating: async () => ({}),
        profilePictureUrl: async () => { throw new Error('no dp'); },
        sendPresenceUpdate: async () => {},
        sendMessage: async (jid, content, opts) => {
            const m = { key: { id: `fake-msg-${sent.length + 1}` }, jid, content, opts };
            sent.push(m);
            return m;
        },
        relayMessage: async () => { throw new Error('relay down'); },
        ...over
    };
    return sock;
}

function groupMsg(gid, sender, text, extraKey = {}) {
    return {
        key: { remoteJid: gid, participant: sender, fromMe: false, id: `msg-${sender.slice(3, 8)}`, ...extraKey },
        message: { conversation: text }
    };
}

function sentTexts(sock) {
    return sock.sent.map((m) => m.content.text || m.content.caption || '');
}

async function redAvatar() {
    return sharp({
        create: { width: 120, height: 120, channels: 4, background: { r: 212, g: 175, b: 55, alpha: 1 } }
    }).png().toBuffer();
}

// ===========================================================================
// (১) ব্যানার / স্পিড
// ===========================================================================

test('APEX/1a: sharp আছে + prewarm 1080×540 PNG বেস বানায়', async () => {
    assert.equal(cardGen.isSharpAvailable(), true, 'sharp লোড হতে হবে');
    const base = await cardGen.prewarmBase();
    assert.ok(Buffer.isBuffer(base), 'prewarm Buffer ফেরে');
    const meta = await sharp(base).metadata();
    assert.equal(meta.width, 1080, 'বেস চওড়া 1080');
    assert.equal(meta.height, 540, 'বেস উঁচু 540');
    assert.equal(meta.format, 'png', 'বেস PNG');
    const logo = cardGen.getFallbackLogo();
    assert.ok(Buffer.isBuffer(logo), 'ফলব্যাক লোগোও প্রি-ওয়ার্ম হয়');
});

test('APEX/1b: composeWelcome — বৈধ 1080×540 PNG, কম্পোজিট <100ms', async () => {
    const avatar = await redAvatar();
    await cardGen.composeWelcome({ avatarBuffer: avatar, displayName: 'Prime Test', memberNo: 123 });
    // Warm মিডিয়ান: একক স্যাম্পল লোড-স্পাইকে (প্যারালাল সুইটে ৩০০ms+ দেখা গেছে)
    // ভুল-পজিটিভ দেয়; ৩টি warm কম্পোজিটের মিডিয়ান <100ms-ই আসল ট্রিপওয়্যার
    // (অডিট C: ~17ms) — প্রোডাকশন কোডে কোনো বদল নেই।
    const samples = [];
    let out = null;
    for (let i = 0; i < 3; i++) {
        const t0 = Date.now();
        out = await cardGen.composeWelcome({ avatarBuffer: avatar, displayName: 'Prime Test', memberNo: 123 });
        samples.push(Date.now() - t0);
    }
    const ms = [...samples].sort((a, b) => a - b)[1];
    assert.ok(Buffer.isBuffer(out), 'compose Buffer ফেরে');
    assert.ok(out.length > 1000, 'খালি PNG নয়: ' + out.length);
    assert.deepEqual(out.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'PNG ম্যাজিক-বাইট');
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, 540);
    assert.equal(meta.format, 'png');
    assert.ok(ms < 100, `কম্পোজিট মিডিয়ান ${ms}ms (স্যাম্পল ${samples.join('/')}) — 100ms-এর ভেতরে থাকতে হবে (অডিট C: ~17ms)`);
});

test('APEX/1c: ব্যানার SVG-তে বাংলা নেই (ফন্ট-সেফটি) + বাংলা নামেও কম্পোজিট ভাঙে না', async () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'lib', 'group', 'welcomeCardGen.js'), 'utf8');
    const texts = [...src.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]);
    assert.ok(texts.length >= 4, 'SVG <text> এলিমেন্ট থাকতে হবে: ' + texts.length);
    for (const t of texts) {
        assert.ok(!/[\u0980-\u09FF]/.test(t), 'SVG <text>-এ বাংলা থাকবে না (Railway-এ tofu হয়): ' + t);
    }
    // বাংলা ডিসপ্লে-নাম ASCII-তে পরিষ্কার হয়ে যায় — কম্পোজিট তবুও বৈধ PNG।
    const out = await cardGen.composeWelcome({ avatarBuffer: null, displayName: 'স্বাগতম প্রাইম', memberNo: 7 });
    assert.ok(Buffer.isBuffer(out), 'বাংলা নামেও compose ভাঙে না');
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, 540);
});

test('APEX/1d: অ্যাভাটার না থাকলে / নষ্ট হলে ফলব্যাক লোগো দিয়ে কার্ড হয় (DP-ফলব্যাক)', async () => {
    const noAvatar = await cardGen.composeWelcome({ avatarBuffer: null, displayName: 'New Member', memberNo: 1 });
    assert.ok(Buffer.isBuffer(noAvatar), 'null অ্যাভাটারেও compose হয় (ফলব্যাক লোগো)');
    const badAvatar = await cardGen.composeWelcome({ avatarBuffer: Buffer.from('not-an-image'), displayName: 'New Member', memberNo: 2 });
    assert.ok(Buffer.isBuffer(badAvatar), 'নষ্ট অ্যাভাটারেও compose হয় (ফলব্যাক লোগো)');
    for (const out of [noAvatar, badAvatar]) {
        const meta = await sharp(out).metadata();
        assert.equal(meta.width, 1080);
        assert.equal(meta.height, 540);
    }
});

test('APEX/1e: Dockerfile-এ fonts-noto-core আছে (অডিট C §4-§5 — নইলে Railway-এ tofu)', () => {
    const docker = fs.readFileSync(path.join(APP_ROOT, 'Dockerfile'), 'utf8');
    assert.ok(docker.includes('fonts-noto-core'), 'Dockerfile-এ fonts-noto-core থাকতে হবে');
});

// ===========================================================================
// (২) মার্কডাউন-কার্ড
// ===========================================================================

test('APEX/2a: buildWelcomeBody — `> ` ব্লককোট + `MEMBER #` পিল + বহু-জয়েনার লাইন', () => {
    const body = welcomeHandler.buildWelcomeBody({
        groupName: 'AINCRAD MODE',
        greeting: 'শুভ সকাল',
        joiners: [{ jid: '8801000000001@s.whatsapp.net' }, { jid: '8801000000002@s.whatsapp.net' }],
        total: 42,
        inviterName: null, inviterCount: 0, inviterRank: null
    });
    assert.ok(body.includes('> AINCRAD MODE-এ স্বাগতম!'), 'ব্লককোটে গ্রুপ-নাম');
    assert.ok(body.includes('`MEMBER #41–#42`'), 'ব্যাচে মেম্বার-রেঞ্জ পিল (D4: ২ জয়েনার, মোট ৪২)');
    assert.ok(body.includes('শুভ সকাল, @8801000000001 @8801000000002!'), 'দুই মেনশন এক লাইনে');
    assert.ok(body.includes('নতুন মেম্বার (2 জন)'), 'বহু-জয়েনার লাইন');
    assert.ok(body.includes('> ১. স্প্যাম / অশালীন কিছু নয়'), 'গোল্ডেন রুলস ব্লককোটে');
    assert.ok(body.includes('`ডাউনলোড`'), 'ব্যাকটিক-কীওয়ার্ড');
});

test('APEX/2b: ঢাকা-সময় গ্রিটিং — ঘণ্টা-সীমানা (UTC+6)', () => {
    const at = (utcHour) => welcomeHandler.getDhakaGreeting(new Date(Date.UTC(2026, 5, 1, utcHour, 0, 0)));
    assert.equal(at(22), 'শুভ রাত', 'ঢাকা 04:00 → রাত');
    assert.equal(at(23), 'শুভ সকাল', 'ঢাকা 05:00 → সকাল');
    assert.equal(at(5), 'শুভ সকাল', 'ঢাকা 11:00 → সকাল');
    assert.equal(at(6), 'শুভ দুপুর', 'ঢাকা 12:00 → দুপুর');
    assert.equal(at(9), 'শুভ দুপুর', 'ঢাকা 15:00 → দুপুর');
    assert.equal(at(10), 'শুভ বিকেল', 'ঢাকা 16:00 → বিকেল');
    assert.equal(at(12), 'শুভ বিকেল', 'ঢাকা 18:00 → বিকেল');
    assert.equal(at(13), 'শুভ সন্ধ্যা', 'ঢাকা 19:00 → সন্ধ্যা');
    assert.equal(at(17), 'শুভ সন্ধ্যা', 'ঢাকা 23:00 → সন্ধ্যা');
    assert.equal(at(18), 'শুভ রাত', 'ঢাকা 00:00 → রাত');
});

test('APEX/2c: ইনভাইটার প্রগ্রেস বার — ▰/▱ + কাউন্ট/গোল', () => {
    assert.equal(welcomeHandler.progressBar(0, 10), '▱'.repeat(10) + ' 0/10');
    assert.equal(welcomeHandler.progressBar(3, 5), '▰'.repeat(6) + '▱'.repeat(4) + ' 3/5');
    assert.equal(welcomeHandler.progressBar(10, 10), '▰'.repeat(10) + ' 10/10');
    // m-7: পরের ধাপ RANKS-সিঁড়ি (1/3/10/25) — পুরনো [5,10,25,…] নয়।
    assert.equal(welcomeHandler.nextRankGoal(0), 1);
    assert.equal(welcomeHandler.nextRankGoal(1), 3);
    assert.equal(welcomeHandler.nextRankGoal(3), 10);
    assert.equal(welcomeHandler.nextRankGoal(5), 10);
    assert.equal(welcomeHandler.nextRankGoal(24), 25);
    assert.equal(welcomeHandler.nextRankGoal(25), null, 'Legend সর্বোচ্চ — পরের ধাপ নেই');
    const body = welcomeHandler.buildWelcomeBody({
        groupName: 'AINCRAD MODE', greeting: 'শুভ দুপুর',
        joiners: [{ jid: '8801000000001@s.whatsapp.net' }], total: 9,
        inviterName: '@8801000000009', inviterCount: 3, inviterRank: '🥉 Squad Scout'
    });
    assert.ok(body.includes('ইনভাইট করেছে: @8801000000009'), 'ইনভাইটার লাইন');
    assert.ok(body.includes('🥉 Squad Scout'), 'ইনভাইটার র‍্যাংক');
    assert.ok(body.includes('▰'), 'প্রগ্রেস বার আছে');
    assert.ok(body.includes('3/10'), '৩ ইনভাইটে পরের ধাপের গোল 10 (Elite)');
});

test('APEX/2d: ওয়েলকাম কার্ডের ফুটার — ✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ', async () => {
    const gid = '120363011111111102@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    const sent = await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: '8801000000001@s.whatsapp.net' }],
        { total: 1, groupName: 'AINCRAD MODE' });
    assert.ok(sent && sent.key && sent.key.id, 'কার্ড পাঠানো হয়');
    assert.equal(cardCalls.length, 1, 'একটাই কার্ড-কল');
    assert.equal(cardCalls[0].opts.footer, FOOTER, 'ফুটার হুবহু');
    assert.ok(cardCalls[0].opts.body.includes('`MEMBER #1`'), 'বডিতে মেম্বার পিল');
});

// ===========================================================================
// (৩) বাটন
// ===========================================================================

test('APEX/3a: ড্রয়ার প্রথম বাটনে — single_select, ৩ সেকশন × ৮ রো', async () => {
    const sections = welcomeHandler.buildDrawerSections();
    assert.equal(sections.length, 3, 'ড্রয়ারে ৩ সেকশন (ডিরেক্টিভ: Downloads / Help / Growth)');
    assert.deepEqual(sections.map((s) => s.rows.length), [2, 2, 4], 'সেকশন-ভাগ ২/২/৪');
    assert.equal(sections.reduce((s, x) => s + x.rows.length, 0), 8, 'ড্রয়ারে মোট ৮ রো');
    assert.deepEqual(sections.map((s) => s.title),
        ['📥 ডাউনলোড / সেটআপ', '🛠️ রুট / সাপোর্ট', '🏆 কমিউনিটি / র‍্যাংক'], 'সেকশন-শিরোনাম');
    const gid = '120363011111111103@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: '8801000000001@s.whatsapp.net' }],
        { total: 1, groupName: 'AINCRAD MODE' });
    const buttons = cardCalls[0].opts.buttons;
    assert.equal(buttons[0].type, 'single_select', 'প্রথম বাটনই ড্রয়ার');
    assert.deepEqual(buttons[0].sections, sections, 'কার্ডের ড্রয়ার = buildDrawerSections()');
});

test('APEX/3b: ড্রয়ার-রো id আসল কমান্ড-নামের সাথে মেলে + মেনু-স্ট্যাটিক রো ≤22cp', () => {
    const rows = welcomeHandler.buildDrawerSections().flatMap((s) => s.rows);
    assert.deepEqual(rows.map((r) => r.id),
        ['.aincradlink', '.aincradvideo', '.aincradhelp', '.grules', '.topinvite', '.squad', '.myrank', '.aincradnews'],
        'ড্রয়ার-রো id-গুলো (৩ সেকশন × ৮ রো; রুলস-রো .grules — G2/B3)');
    for (const row of rows) {
        const name = row.id.replace(/^\./, '');
        assert.ok(fs.existsSync(path.join(APP_ROOT, 'commands', `${name}.js`)),
            `ড্রয়ার-রো ${row.id}-এর কমান্ড-ফাইল থাকতে হবে`);
    }
    const helpSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'help.js'), 'utf8');
    // stream 7 মেনু-স্লট ফিক্স: পুরনো ৩৪cp/৩২cp রো ২+২ রো-তে ভাগ হয়েছে।
    for (const row of ["cmd: 'topinvite / myrank'", "cmd: 'squad / intro'", "cmd: 'aincradlink / video'", "cmd: 'news / help'"]) {
        assert.ok(helpSrc.includes(row), 'মেনু-স্ট্যাটিক রো: ' + row);
    }
    assert.ok(!helpSrc.includes('topinvite / myrank / squad / intro'), 'পুরনো ৩৪cp রো আর নেই');
    assert.ok(!helpSrc.includes('aincradlink / video / news / help'), 'পুরনো ৩২cp রো আর নেই');
    const staticCmds = [...helpSrc.matchAll(/\{ cmd: '([^']+)'/g)].map((m) => m[1]);
    assert.equal(staticCmds.length, 80, 'স্ট্যাটিক রো ৮০ (৭৮ + স্লট-ভাগে +২)');
    for (const cmd of staticCmds) {
        assert.ok([...cmd].length <= 22, `মেনু-স্লট >22cp: ${cmd} (${[...cmd].length}cp)`);
    }
});

test('APEX/3c: cta_url ডাউনলোড হাব + wa.me/?text= ইনভাইট (যাচাইকৃত কোড)', async () => {
    const gid = '120363011111111104@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: '8801000000001@s.whatsapp.net' }],
        { total: 1, groupName: 'AINCRAD MODE' });
    const buttons = cardCalls[0].opts.buttons;
    assert.equal(buttons[1].type, 'cta_url', '২য় বাটন ডাউনলোড');
    assert.equal(buttons[1].url, HUB_URL, 'ডাউনলোড হাব URL');
    assert.equal(buttons[2].type, 'cta_url', '৩য় বাটন ইনভাইট');
    assert.ok(buttons[2].url.startsWith('https://wa.me/?text='), 'wa.me শেয়ার-লিংক');
    const decoded = decodeURIComponent(buttons[2].url);
    assert.ok(decoded.includes(`https://chat.whatsapp.com/${VERIFIED_CODE}`),
        'ইনভাইট-টেক্সটে যাচাইকৃত গ্রুপ-কোড');
    assert.equal(welcomeHandler.VERIFIED_INVITE_CODE, VERIFIED_CODE, 'কোড-ধ্রুবক');
});

test('APEX/3d: cta_copy ইন্ট্রো ফরম্যাট — ১৮০ ক্যাপের ভেতরে + normalize shape', async () => {
    const gid = '120363011111111105@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: '8801000000001@s.whatsapp.net' }],
        { total: 1, groupName: 'AINCRAD MODE' });
    const copyBtn = cardCalls[0].opts.buttons[4];
    assert.equal(cardCalls[0].opts.buttons.length, 5, 'মোট ৫ বাটন — কপি ৫ম (৪র্থ .aincradhelp quick_reply)');
    assert.equal(copyBtn.type, 'cta_copy', '৫ম বাটন কপি');
    assert.equal(copyBtn.copyCode, welcomeHandler.INTRO_COPY_TEXT, 'ইন্ট্রো ফরম্যাট');
    assert.ok(copyBtn.copyCode.length <= 180, `ইন্ট্রো ${copyBtn.copyCode.length} অক্ষর — ১৮০-এর ভেতরে`);
    assert.equal(copyBtn.copyInFallback, true, 'ফলব্যাকে কী রাখার opt-in আছে');
    const norm = normalizeNativeButtons([copyBtn], null);
    assert.equal(norm.length, 1);
    assert.equal(norm[0].name, 'cta_copy');
    const params = JSON.parse(norm[0].buttonParamsJson);
    assert.equal(params.copy_code, welcomeHandler.INTRO_COPY_TEXT, 'copy_code হুবহু');
    assert.equal(params.display_text, copyBtn.text);
});

test('APEX/3e: normalizeNativeButtons cta_copy ক্যাপ — ডিফল্ট ১৮০, ceiling ১৫০০', () => {
    const long200 = 'x'.repeat(200);
    const n1 = normalizeNativeButtons([{ text: 'কপি', id: 'c1', type: 'cta_copy', copyCode: long200 }], null);
    assert.equal(JSON.parse(n1[0].buttonParamsJson).copy_code.length, 180, 'ডিফল্ট ক্যাপ ১৮০-তে slice');
    const long1000 = 'y'.repeat(1000);
    const n2 = normalizeNativeButtons([{ text: 'কপি', id: 'c2', type: 'cta_copy', copyCode: long1000, copyCodeMaxLen: 1500 }], null);
    assert.equal(JSON.parse(n2[0].buttonParamsJson).copy_code.length, 1000, '1500 ক্যাপে পুরো ১০০০ যায়');
    const url = normalizeNativeButtons([{ text: 'হাব', type: 'cta_url', url: HUB_URL }], null);
    assert.equal(url[0].name, 'cta_url');
    assert.equal(JSON.parse(url[0].buttonParamsJson).merchant_url, HUB_URL, 'merchant_url = url-এর কপি');
    const drawer = normalizeNativeButtons([{ text: 'মেনু', type: 'single_select', sections: welcomeHandler.buildDrawerSections() }], null);
    assert.equal(drawer[0].name, 'single_select');
    const drawerSecs = JSON.parse(drawer[0].buttonParamsJson).sections;
    assert.equal(drawerSecs.length, 3, 'ড্রয়ার ৩ সেকশন');
    assert.equal(drawerSecs.reduce((s, x) => s + x.rows.length, 0), 8, 'ড্রয়ার মোট ৮ রো');
});

test('APEX/3f: রিলে-ফেইলে ফলব্যাকে opt-in কপি-কী থাকে, opt-in ছাড়া সিক্রেট আসে না', async () => {
    const gid = '120363011111111106@g.us';
    const sock = makeSock();
    const sent = await realSendInteractiveCard(sock, gid, {
        body: 'ফলব্যাক-পরীক্ষা',
        footer: FOOTER,
        headerTitle: 'টেস্ট',
        headerType: 'text',
        allowGroupLinks: true,
        buttons: [
            { text: 'সিক্রেট কপি', id: 'copy_secret', type: 'cta_copy', copyCode: 'SECRET-FAKE-SESSION-12345' },
            { text: 'ইন্ট্রো কপি', id: 'copy_intro', type: 'cta_copy', copyCode: welcomeHandler.INTRO_COPY_TEXT, copyInFallback: true },
            { text: 'ডাউনলোড হাব', type: 'cta_url', url: HUB_URL }
        ]
    });
    assert.ok(sent, 'ফলব্যাকেও মেসেজ যায় (null নয়)');
    const payload = sock.sent[0].content;
    const text = payload.caption || payload.text || '';
    assert.ok(text.includes(welcomeHandler.INTRO_COPY_TEXT), 'opt-in কী ফলব্যাকে আছে');
    assert.ok(!text.includes('SECRET-FAKE-SESSION-12345'), 'opt-in ছাড়া সিক্রেট ফলব্যাকে আসে না');
    assert.ok(text.includes(HUB_URL), 'cta_url লাইন ফলব্যাকে আছে');
});

test('APEX/3g: ওয়েলকাম রিলে-ফেইল → ইমেজ+ক্যাপশন ফলব্যাকে কপি-কী + হাব-লিংক থাকে', async () => {
    const gid = '120363011111111107@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    cardMode = 'null';
    try {
        const sent = await welcomeHandler.sendWelcomeCard(sock, gid,
            [{ jid: '8801000000001@s.whatsapp.net' }],
            { total: 1, groupName: 'AINCRAD MODE' });
        assert.ok(sent, 'ফলব্যাক-সেন্ড হয়');
        assert.equal(cardCalls.length, 1, 'কার্ড-চেষ্টা একবার');
        const payload = sock.sent[0].content;
        assert.ok(Buffer.isBuffer(payload.image), 'ফলব্যাক ইমেজ-মেসেজ (ব্যানার/DP/লোগো)');
        assert.ok(payload.caption.includes(welcomeHandler.INTRO_COPY_TEXT), 'ক্যাপশনে ইন্ট্রো-কী');
        assert.ok(payload.caption.includes(HUB_URL), 'ক্যাপশনে হাব-লিংক');
        assert.ok(payload.caption.includes(FOOTER), 'ক্যাপশনে ফুটার');
    } finally {
        cardMode = 'ok';
    }
});

// ===========================================================================
// (৪) গ্রোথ / অ্যান্টি-চিট
// ===========================================================================

test('APEX/4a: ইউনিক ইনভাইট কাউন্ট — রি-অ্যাডে বাড়ে না, নিজেকে গুনে না', () => {
    const gid = '120363011111111108@g.us';
    const inviter = '8801000000009@s.whatsapp.net';
    const a = '8801000000001@s.whatsapp.net';
    const b = '8801000000002@s.whatsapp.net';
    let r = growth.recordInvite(gid, inviter, a);
    assert.equal(r.counted, true);
    assert.equal(r.total, 1);
    r = growth.recordInvite(gid, inviter, a);
    assert.equal(r.counted, false, 'একই জনকে আবার অ্যাড করলে গুনবে না');
    assert.equal(r.total, 1);
    r = growth.recordInvite(gid, inviter, b);
    assert.equal(r.counted, true);
    assert.equal(r.total, 2);
    r = growth.recordInvite(gid, inviter, inviter);
    assert.equal(r.counted, false, 'নিজেকে ইনভাইট গুনবে না');
    assert.equal(growth.getInviteCount(gid, inviter), 2, 'ইউনিক কাউন্ট ২');
    assert.equal(growth.getInviteCount(gid, '8801000000099@s.whatsapp.net'), 0, 'অচেনা ইউজার ০');
});

test('APEX/4b: র‍্যাংক আনলক — 1–2 / 3–9 / 10–24 / 25+', () => {
    assert.equal(growth.getRank(0).key, 'newcomer');
    assert.equal(growth.getRank(1).key, 'supporter');
    assert.equal(growth.getRank(2).key, 'supporter');
    assert.equal(growth.getRank(2).progress, 0.5, '২ ইনভাইটে Supporter ৫০%');
    assert.equal(growth.getRank(3).key, 'scout');
    assert.equal(growth.getRank(9).key, 'scout');
    assert.equal(growth.getRank(10).key, 'elite');
    assert.equal(growth.getRank(24).key, 'elite');
    assert.equal(growth.getRank(25).key, 'legend');
    assert.equal(growth.getRank(25).next, null, 'Legend সর্বোচ্চ');
    assert.equal(growth.getRank(100).key, 'legend');
    assert.equal(growth.getRank(100).progress, 1);
    const gid = '120363011111111109@g.us';
    const inviter = '8801000000009@s.whatsapp.net';
    const r1 = growth.recordInvite(gid, inviter, '8801000000001@s.whatsapp.net');
    assert.equal(r1.rankUp, true, '০→১: newcomer থেকে supporter — rankUp');
    assert.equal(r1.rank.key, 'supporter');
    growth.recordInvite(gid, inviter, '8801000000002@s.whatsapp.net');
    const r3 = growth.recordInvite(gid, inviter, '8801000000003@s.whatsapp.net');
    assert.equal(r3.rankUp, true, '২→৩: supporter থেকে scout — rankUp');
    assert.equal(r3.rank.key, 'scout');
});

test('APEX/4c: মাইলস্টোন ওয়ান্স-অনলি — ২৫ একবারই ফায়ার হয়', () => {
    const gid = '120363011111111110@g.us';
    const hit1 = growth.checkMilestone(gid, 25);
    assert.ok(hit1, '২৫-এ মাইলস্টোন ফায়ার হয়');
    assert.equal(hit1.milestone, 25);
    const hit2 = growth.checkMilestone(gid, 25);
    assert.equal(hit2, null, 'একই মাইলস্টোন দ্বিতীয়বার ফায়ার হয় না');
    const hit3 = growth.checkMilestone(gid, 30);
    assert.equal(hit3, null, '৩০-এ কোনো নতুন মাইলস্টোন নেই');
    const hit4 = growth.checkMilestone(gid, 50);
    assert.equal(hit4.milestone, 50, '৫০ আলাদা মাইলস্টোন');
    assert.deepEqual(growth.MILESTONES, [25, 50, 100, 250, 500, 1000]);
});

test('APEX/4d: .intro → .squad — প্রোফাইল সেভ হলে স্কোয়াডে দেখায়', async () => {
    const gid = '120363011111111111@g.us';
    const sender = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    const profile = '.intro নাম: Test User | ফোন: 01811111111 | Root/Non-Root: Root | UID: UID123';
    await introCmd(sock, gid, groupMsg(gid, sender, profile), 'নাম: Test User | ফোন: 01811111111 | Root/Non-Root: Root | UID: UID123');
    const texts = sentTexts(sock);
    assert.ok(texts.some((t) => t.includes('প্রোফাইল সেভ হয়েছে') && t.includes('UID123')),
        '.intro-তে "প্রোফাইল সেভ হয়েছে" কনফার্মেশন: ' + JSON.stringify(texts));
    assert.ok(!texts.some((t) => t.includes('VERIFIED')),
        '.intro-তে VERIFIED লেবেল নেই — আসল যাচাই ছাড়া দাবি নয় (L-3)');
    const saved = growth.getProfile(gid, sender);
    assert.ok(saved, 'প্রোফাইল growthEngine-এ সেভ হয়');
    assert.equal(saved.name, 'Test User');
    assert.equal(saved.uid, 'UID123');
    assert.equal(saved.root, 'Root');
    cardCalls.length = 0;
    await squadCmd(sock, gid, groupMsg(gid, sender, '.squad'));
    assert.equal(cardCalls.length, 1, '.squad কার্ড যায়');
    assert.ok(cardCalls[0].opts.body.includes('Test User'), 'স্কোয়াডে নাম');
    assert.ok(cardCalls[0].opts.body.includes('UID123'), 'স্কোয়াডে UID');
    assert.ok(cardCalls[0].opts.body.includes('1 জন প্রোফাইল দেওয়া মেম্বার'), 'স্কোয়াড-কাউন্ট (VERIFIED নয়)');
    // অসম্পূর্ণ প্রোফাইল (UID নেই) — সেভ হয় না, ফরম্যাট-হিন্ট যায়।
    const sock2 = makeSock();
    await introCmd(sock2, gid, groupMsg(gid, '8801000000002@s.whatsapp.net', '.intro নাম: Only Name'), 'নাম: Only Name');
    assert.ok(sentTexts(sock2).some((t) => t.includes('নাম আর UID অবশ্যই')),
        'নাম/UID ছাড়া ফরম্যাট-হিন্ট');
    assert.equal(growth.getProfile(gid, '8801000000002@s.whatsapp.net'), null, 'অসম্পূর্ণ প্রোফাইল সেভ হয় না');
});

test('APEX/4e: ওয়েলকাম কার্ডে রিপ্লাই দিয়ে .intro — প্রোফাইল সেভ হয়', async () => {
    const gid = '120363011111111112@g.us';
    const sender = '8801000000001@s.whatsapp.net';
    setFeatures(gid, { welcome: true, growth: true });
    const sock = makeSock();
    cardCalls.length = 0;
    await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: sender }], { total: 1, groupName: 'AINCRAD MODE' });
    const cardId = cardCalls[0] && 'fake-card-1';
    assert.equal(cardId, 'fake-card-1');
    const replyMsg = {
        key: { remoteJid: gid, participant: sender, fromMe: false, id: 'reply-1' },
        message: {
            extendedTextMessage: {
                text: 'নাম: Reply User | ফোন: 01822222222 | Root/Non-Root: Non-Root | UID: UID999',
                contextInfo: {
                    stanzaId: 'fake-card-1',
                    quotedMessage: { imageMessage: { caption: 'welcome' } }
                }
            }
        }
    };
    const ok = await welcomeHandler.handleIntroReply(sock, gid, replyMsg, replyMsg.message.extendedTextMessage.text);
    assert.equal(ok, true, 'কার্ড-রিপ্লাই intro ধরা হয়');
    assert.ok(sentTexts(sock).some((t) => t.includes('প্রোফাইল সেভ হয়েছে') && t.includes('UID999')),
        'রিপ্লাই-পথেও "প্রোফাইল সেভ হয়েছে" কনফার্মেশন');
    assert.ok(!sentTexts(sock).some((t) => t.includes('VERIFIED')),
        'রিপ্লাই-পথেও VERIFIED লেবেল নেই (L-3)');
    assert.equal(growth.getProfile(gid, sender).uid, 'UID999');
});

test('APEX/4f: .topinvite বোর্ড + ইনভাইট/র‍্যাংক/স্কোয়াড বাটন', async () => {
    const gid = '120363011111111113@g.us';
    const a = '8801000000009@s.whatsapp.net';
    const b = '8801000000008@s.whatsapp.net';
    growth.recordInvite(gid, a, '8801000000001@s.whatsapp.net');
    growth.recordInvite(gid, a, '8801000000002@s.whatsapp.net');
    growth.recordInvite(gid, b, '8801000000003@s.whatsapp.net');
    const sock = makeSock();
    cardCalls.length = 0;
    await topinviteCmd(sock, gid, groupMsg(gid, a, '.topinvite'));
    assert.equal(cardCalls.length, 1);
    const { body, buttons } = cardCalls[0].opts;
    assert.ok(body.includes('টপ ইনভাইটার'), 'বোর্ড-শিরোনাম');
    assert.ok(body.includes('@8801000000009'), 'শীর্ষ ইনভাইটার');
    assert.ok(body.includes('*2* ইনভাইট'), 'কাউন্ট ২');
    assert.equal(buttons[0].type, 'cta_url', 'ইনভাইট বাটন cta_url');
    assert.ok(buttons[0].url.startsWith('https://wa.me/?text='), 'wa.me শেয়ার');
    assert.ok(decodeURIComponent(buttons[0].url).includes(`chat.whatsapp.com/${VERIFIED_CODE}`),
        'ইনভাইট-লিংকে যাচাইকৃত কোড');
    assert.equal(buttons[1].id, '.myrank', '২য় বাটন .myrank');
    assert.equal(buttons[2].id, '.squad', '৩য় বাটন .squad');
});

test('APEX/4g: .myrank — নিজের র‍্যাংক + প্রগ্রেস বার', async () => {
    const gid = '120363011111111114@g.us';
    const user = '8801000000009@s.whatsapp.net';
    // ৫ ইনভাইট: Scout (৩–৯), প্রগ্রেস (৫−৩)/(১০−৩) ≈ ২৯% — ▰/▱ দুটোই থাকে।
    for (let i = 1; i <= 5; i++) growth.recordInvite(gid, user, `880100000000${i}@s.whatsapp.net`);
    const sock = makeSock();
    cardCalls.length = 0;
    await myrankCmd(sock, gid, groupMsg(gid, user, '.myrank'));
    assert.equal(cardCalls.length, 1);
    const body = cardCalls[0].opts.body;
    assert.ok(body.includes('Squad Scout'), '৫ ইনভাইটে Scout');
    assert.ok(body.includes('*5*টি'), 'কাউন্ট ৫');
    assert.ok(body.includes('▰') && body.includes('▱'), 'প্রগ্রেস বার (ভরা + খালি)');
    assert.ok(body.includes('29%'), 'প্রগ্রেস শতাংশ');
    assert.ok(body.includes('পরের র‍্যাংক'), 'পরের র‍্যাংকের লাইন');
    assert.equal(cardCalls[0].opts.buttons[0].id, '.topinvite');
    assert.equal(cardCalls[0].opts.buttons[1].id, '.squad');
});

test('APEX/4h: .aincradnews ওনার-গেট — সাধারণ মেম্বার আটকায়, ওনার কার্ড পাঠায়', async () => {
    const gid = '120363011111111115@g.us';
    const member = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    cardCalls.length = 0;
    await aincradnewsCmd(sock, gid, groupMsg(gid, member, '.aincradnews নতুন মড এসেছে'), 'নতুন মড এসেছে');
    assert.equal(cardCalls.length, 0, 'মেম্বারের নিউজে কার্ড যায় না');
    assert.equal(sock.sent.length, 1, 'গেট-মেসেজ যায়');
    assert.ok(sentTexts(sock)[0].length > 0, 'গেট-মেসেজ খালি নয়');
    const ownerSock = makeSock();
    const ownerMsg = groupMsg(gid, '8801869332798@s.whatsapp.net', '.aincradnews নতুন মড এসেছে', { fromMe: true });
    await aincradnewsCmd(ownerSock, gid, ownerMsg, 'নতুন মড এসেছে');
    assert.equal(cardCalls.length, 1, 'ওনারের নিউজে কার্ড যায়');
    assert.ok(cardCalls[0].opts.body.includes('OFFICIAL UPDATE'), 'অফিসিয়াল আপডেট কার্ড');
    assert.ok(cardCalls[0].opts.body.includes('নতুন মড এসেছে'), 'নিউজ-টেক্সট কার্ডে');
});

test('APEX/4i: .rules গ্রুপ-কার্ড — ওনার-রুলস পথ অক্ষত (main.js ডেলিগেট)', async () => {
    const gid = '120363011111111116@g.us';
    const member = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    cardCalls.length = 0;
    await rulesCmd(sock, gid, groupMsg(gid, member, '.rules'));
    assert.equal(cardCalls.length, 1, 'গ্রুপে রুলস-কার্ড যায়');
    assert.ok(cardCalls[0].opts.body.includes('গ্রুপ রুলস'), 'গ্রুপ-রুলস বডি');
    assert.ok(cardCalls[0].opts.body.includes('স্প্যাম নয়'), 'রুল ১');
    assert.equal(cardCalls[0].opts.footer, FOOTER);
    assert.equal(cardCalls[0].opts.buttons[1].id, '.aincradhelp', 'সাহায্য-বাটন');
    const mainSrc = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('handleOwnerRulesCommand'), 'ওনার-রুলস হ্যান্ডলার main.js-এ আছে');
    const rulesSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'rules.js'), 'utf8');
    assert.ok(rulesSrc.includes('handleOwnerRulesCommand'), 'rules.js ওনার/DM-তে ওনার-রুলসে ডেলিগেট করে');
    assert.ok(rulesSrc.includes('GROUP_RULES_TEXT'), 'গ্রুপ-রুলস টেক্সট আলাদা');
});

// ===========================================================================
// (৫) বার্স্ট / অ্যান্টি-লিংক / অটো-FAQ
// ===========================================================================

test('APEX/5a: বার্স্ট — ৩.৫s-এ ৪ জন জয়েন → ১ কার্ড, ৪ মেনশন', async () => {
    const gid = '120363011111111117@g.us';
    const inviter = '8801000000009@s.whatsapp.net';
    setFeatures(gid, { welcome: true, growth: true });
    const sock = makeSock();
    cardCalls.length = 0;
    const update = {
        id: gid, action: 'add',
        participants: [
            '8801000000001@s.whatsapp.net', '8801000000002@s.whatsapp.net',
            '8801000000003@s.whatsapp.net', '8801000000004@s.whatsapp.net'
        ],
        author: inviter
    };
    const handled = await welcomeHandler.handleParticipantUpdate(sock, update);
    assert.equal(handled, true, 'AINCRAD গ্রুপের add হ্যান্ডল হয়');
    // ব্যাচ ফ্লাশ: queueJoin-এর ৩.৫s টাইমারই ফ্লাশ করে (flushJoinBatch
    // এক্সপোর্ট নয়); তাই ৪.০s অপেক্ষা করে টাইমার-ফ্লাশ যাচাই করো — ৩.৬s ছিল
    // মাত্র ১০০ms স্ল্যাক, প্যারালাল সুইটের ইভেন্ট-লুপ ল্যাগে (৩৬০২ms-এ ফেইল
    // দেখা গেছে) রেস হতো; ৫০০ms স্ল্যাকে assert একই (১ কার্ড, ৪ মেনশন)।
    await new Promise((r) => setTimeout(r, 4000));
    assert.equal(cardCalls.length, 1, '৪ জনে ঠিক ১ কার্ড');
    const { body, mentions } = cardCalls[0].opts;
    assert.equal(mentions.length, 4, '৪ মেনশন');
    for (let i = 1; i <= 4; i++) assert.ok(body.includes(`@880100000000${i}`), `মেনশন ${i}`);
    assert.ok(body.includes('`MEMBER #2–#5`'), 'মোট মেম্বার ৫ — ব্যাচ-রেঞ্জ #2–#5 (D4)');
    assert.equal(growth.getInviteCount(gid, inviter), 4, 'ইনভাইটার-কাউন্ট ৪');
    assert.equal(welcomeHandler.BURST_WAIT_MS, 3500, 'বার্স্ট-উইন্ডো ৩.৫s পিন');
});

test('APEX/5b: ৬০s ডুপ্লিকেট গার্ড — একই জয়েন ৬০s-এ দুবার গুনে না', () => {
    const gid = '120363011111111118@g.us';
    const jid = '8801000000001@s.whatsapp.net';
    assert.equal(welcomeHandler.isDuplicateJoin(gid, jid), false, 'প্রথম জয়েন ডুপ্লিকেট নয়');
    assert.equal(welcomeHandler.isDuplicateJoin(gid, jid), true, '৬০s-এ দ্বিতীয় জয়েন ডুপ্লিকেট');
    assert.equal(welcomeHandler.isDuplicateJoin(gid, '8801000000002@s.whatsapp.net'), false, 'অন্য জয়েনার ডুপ্লিকেট নয়');
    assert.equal(welcomeHandler.DUP_GUARD_MS, 60 * 1000, 'গার্ড ৬০s পিন');
});

test('APEX/5c: অ্যান্টি-লিংক — হোয়াইটলিস্টেড prime-web + নিজের ইনভাইট পাস', async () => {
    const gid = '120363011111111119@g.us';
    setFeatures(gid, { antilink: true });
    const sender = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    const msg = groupMsg(gid, sender, 'ডাউনলোড করো https://prime-web.netlify.app/downloads/aincrad-mods');
    const r1 = await antiLink.handleAincradAntiLink(sock, gid, msg, msg.message.conversation, sender);
    assert.equal(r1, false, 'prime-web লিংকে কিছু হয় না');
    const msg2 = groupMsg(gid, sender, `জয়েন করো https://chat.whatsapp.com/${VERIFIED_CODE}`);
    const r2 = await antiLink.handleAincradAntiLink(sock, gid, msg2, msg2.message.conversation, sender);
    assert.equal(r2, false, 'নিজের গ্রুপের ইনভাইট-লিংকে কিছু হয় না');
    assert.equal(sock.sent.length, 0, 'কোনো ডিলিট/ওয়ার্নিং যায় না');
    assert.equal(antiLink.classifyLinks('শুধু https://prime-web.netlify.app আছে', VERIFIED_CODE).whitelistedOnly, true);
    assert.equal(antiLink.classifyLinks(`https://chat.whatsapp.com/${VERIFIED_CODE}`, VERIFIED_CODE).foreignInvite, false);
});

test('APEX/5d: অ্যান্টি-লিংক — স্প্যাম লিংক ডিলিট + স্ট্রাইক, ৩/৩-এ অ্যাডমিন অ্যালার্ট (কিক নয়)', async () => {
    const gid = '120363011111111120@g.us';
    setFeatures(gid, { antilink: true });
    const sender = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    const spamText = 'ফ্রি পাও https://bit.ly/abc123 এখনই নাও';
    for (let n = 1; n <= 3; n++) {
        const msg = groupMsg(gid, sender, spamText);
        const r = await antiLink.handleAincradAntiLink(sock, gid, msg, spamText, sender);
        assert.equal(r, true, `স্ট্রাইক ${n} হ্যান্ডল হয়`);
    }
    const deletes = sock.sent.filter((m) => m.content && m.content.delete);
    assert.equal(deletes.length, 3, '৩ বারই ডিলিট-কল');
    assert.ok(deletes.every((m) => m.content.delete && !m.content.text), 'ডিলিট-পেলোডে টেক্সট নেই');
    const texts = sentTexts(sock);
    assert.ok(texts.some((t) => t.includes('স্ট্রাইক 1/3')), '১ম স্ট্রাইক ওয়ার্নিং');
    assert.ok(texts.some((t) => t.includes('স্ট্রাইক 2/3')), '২য় স্ট্রাইক ওয়ার্নিং');
    assert.ok(texts.some((t) => t.includes('৩/৩ স্ট্রাইক')), '৩য় স্ট্রাইকে অ্যাডমিন অ্যালার্ট');
    assert.ok(texts.some((t) => t.includes('অটো-কিক বন্ধ')), 'অটো-কিক OFF ঘোষণা');
    assert.ok(!texts.some((t) => /kick|কিক কর(া|ছি|বো)/i.test(t) && !t.includes('অটো-কিক বন্ধ')),
        'কিক-অ্যাকশন মেসেজ নেই');
    // বিদেশি ইনভাইট-লিংকও ধরা হয়।
    const foreign = `জয়েন করো https://chat.whatsapp.com/AAAAAAAAAAAAAAAAAAAA`;
    const msgF = groupMsg(gid, sender, foreign);
    const rF = await antiLink.handleAincradAntiLink(sock, gid, msgF, foreign, sender);
    assert.equal(rF, true, 'অচেনা গ্রুপ-ইনভাইট ধরা হয়');
    assert.equal(antiLink.MAX_STRIKES, 3, '৩-স্ট্রাইক পিন');
});

test('APEX/5e: অটো-FAQ — টপিক ম্যাচ, ৯০s কুলডাউন, এস্কালেশন', async () => {
    assert.equal(autoFaq.matchTopic('ডাউনলোড লিংক চাই'), 'download');
    assert.equal(autoFaq.matchTopic('ভিডিও টিউটোরিয়াল চাই'), 'video');
    assert.equal(autoFaq.matchTopic('সেটআপ কিভাবে করবো'), 'setup');
    assert.equal(autoFaq.matchTopic('নতুন আপডেট কবে আসবে?'), 'update');
    assert.equal(autoFaq.matchTopic('আজকে আবহাওয়া কেমন'), null, 'সাধারণ আড্ডায় ঢোকে না');
    assert.equal(autoFaq.matchTopic('.aincradlink'), null, 'কমান্ডে ঢোকে না');
    assert.equal(autoFaq.matchTopic('বুটলোডার আনলক কিভাবে করবো'), 'escalation');
    assert.equal(autoFaq.COOLDOWN_MS, 90 * 1000, 'কুলডাউন ৯০s পিন');
    const gid = '120363011111111121@g.us';
    setFeatures(gid, { autofaq: true });
    const sock = makeSock();
    const msg = groupMsg(gid, '8801000000001@s.whatsapp.net', 'ডাউনলোড লিংক চাই');
    cardCalls.length = 0;
    const first = await autoFaq.handleAutoFaq(sock, gid, msg, 'ডাউনলোড লিংক চাই');
    assert.equal(first, true, 'প্রথম FAQ-উত্তর যায়');
    assert.equal(cardCalls.length, 1, 'Tier 1 মিনি-কার্ড');
    assert.ok(cardCalls[0].opts.body.includes('AINCRAD ডাউনলোড'), 'ডাউনলোড-টপিক বডি');
    const second = await autoFaq.handleAutoFaq(sock, gid, msg, 'ডাউনলোড লিংক চাই');
    assert.equal(second, false, '৯০s-এ একই টপিকে দ্বিতীয় উত্তর যায় না');
    assert.equal(cardCalls.length, 1, 'কুলডাউনে কার্ড বাড়ে না');
    // L-4: এস্কালেশন অন্য সেন্ডার থেকে — একই ইউজারের ৬০s পার-ইউজার
    // কুলডাউন প্রথম FAQ-উত্তরের পর দ্বিতীয় ট্রিগার আটকাত।
    const escMsg = groupMsg(gid, '8801000000002@s.whatsapp.net', 'বুটলোডার আনলক করতে চাই');
    const esc = await autoFaq.handleAutoFaq(sock, gid, escMsg, 'বুটলোডার আনলক করতে চাই');
    assert.equal(esc, true, 'Tier 3 এস্কালেশন যায়');
    assert.ok(sentTexts(sock).some((t) => t.includes('প্রাইম মনির')), 'এস্কালেশনে ওনার-নাম');
});

test('APEX/5f: ০ × "This message was deleted" — APEX সোর্সে টেম্প-স্ট্যাটাস টেক্সট নেই', () => {
    const files = [
        'lib/group/antiLink.js', 'lib/group/autoFaq.js', 'lib/group/welcomeHandler.js',
        'lib/group/welcomeCardGen.js', 'lib/group/growthEngine.js', 'lib/buttonEngine.js',
        'commands/aincradlink.js', 'commands/aincradvideo.js', 'commands/aincradhelp.js',
        'commands/aincradnews.js', 'commands/topinvite.js', 'commands/myrank.js',
        'commands/squad.js', 'commands/intro.js', 'commands/rules.js'
    ];
    for (const f of files) {
        const src = fs.readFileSync(path.join(APP_ROOT, f), 'utf8');
        assert.equal(src.includes('This message was deleted'), false, `${f}-এ টেম্প-স্ট্যাটাস টেক্সট থাকবে না`);
    }
    const alSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'group', 'antiLink.js'), 'utf8');
    assert.ok(alSrc.includes('{ delete: message.key }'), 'ডিলিট শুধু { delete: key } পেলোডে — টেক্সট-মেসেজ নয়');
});

test('APEX/5g: বুট-স্ক্যান — যাচাইকৃত JID-র AINCRAD গ্রুপেই ফিচার ON (M-3)', async () => {
    const gid = '120363011111111122@g.us';
    const other = '120363011111111123@g.us';
    const sock = makeSock({
        // M-3: যাচাইকৃত গ্রুপ-JID ইনভাইট-কোড থেকে আসে — নাম-মাত্র মিল নয়।
        groupGetInviteInfo: async (code) => {
            assert.equal(code, VERIFIED_CODE, 'স্ক্যান যাচাইকৃত ইনভাইট-কোড দিয়েই লুকআপ করে');
            return { id: gid };
        },
        groupFetchAllParticipating: async () => ([
            { id: gid, subject: 'AINCRAD MODE' },
            { id: other, subject: 'Random Friends' }
        ])
    });
    const res = await welcomeHandler.scanAincradGroups(sock);
    assert.equal(res.scanned, 2, '২ গ্রুপ স্ক্যান হয়');
    assert.equal(res.enabled, 1, 'শুধু যাচাইকৃত AINCRAD গ্রুপ এনাবল হয়');
    assert.equal(features.get(`${gid}:welcome`), true, 'AINCRAD গ্রুপে welcome ON');
    assert.equal(features.get(`${other}:welcome`), undefined, 'অন্য গ্রুপে কিছু ON হয় না');
});

// ===========================================================================
// (৬) ফেজ ৩ (stream 7) — ৫ম বাটন, .grules, H-1, উইকলি, goodbye,
// ব্যানার-ডেলিভারি, অ্যান্টি-রেইড, once-only, চেকলিস্ট, canonical JID,
// getGroupTotal, prewarm রিট্রাই, news-ক্যাপ/lastBroadcast, squad-ক্যাপ,
// "প্রোফাইল সেভ হয়েছে" লেবেল
// ===========================================================================

// 6f-এর আপলোড-স্টাব sock: waUploadToServer কল গোনে, স্ট্রিম খেয়ে নেয়।
function makeUploadSock() {
    let uploads = 0;
    const sock = makeSock({
        waUploadToServer: async (stream) => {
            uploads += 1;
            for await (const _chunk of stream) { /* consume */ }
            return {
                directPath: '/fake/path', mediaKey: Buffer.alloc(32),
                fileSha256: Buffer.alloc(32), fileEncSha256: Buffer.alloc(32),
                mediaKeyTimestamp: 1
            };
        }
    });
    sock.uploadCount = () => uploads;
    return sock;
}

// 6f-এর >90KB টেস্ট-ইনপুট: মসৃণ প্যাটার্ন — PNG বড় (১.৭MB), JPEG ছোট।
async function patternPng() {
    const w = 1080, h = 540, n = w * h * 3, raw = Buffer.alloc(n);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 3;
            raw[i] = Math.floor(127 + 127 * Math.sin(x / 37) + 30 * Math.sin(y / 11));
            raw[i + 1] = Math.floor(127 + 127 * Math.sin((x + y) / 53));
            raw[i + 2] = Math.floor(127 + 127 * Math.cos(x / 29) * Math.sin(y / 43));
        }
    }
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

test('APEX/6a: ৫ম বাটন — quick_reply `.aincradhelp`, মোট ৫ বাটন, ৬ষ্ঠ স্লট খালি', async () => {
    const gid = '120363011111111202@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    await welcomeHandler.sendWelcomeCard(sock, gid,
        [{ jid: '8801000000001@s.whatsapp.net' }],
        { total: 1, groupName: 'AINCRAD MODE' });
    const buttons = cardCalls[0].opts.buttons;
    assert.equal(buttons.length, 5, 'মোট ৫ বাটন (৬-ক্যাপের ভেতরে; ৬ষ্ঠ স্লট ইচ্ছা করে খালি)');
    assert.equal(buttons[0].type, 'single_select', '১ম ড্রয়ার');
    assert.equal(buttons[1].type, 'cta_url', '২য় ডাউনলোড');
    assert.equal(buttons[2].type, 'cta_url', '৩য় ইনভাইট');
    assert.equal(buttons[3].type, 'quick_reply', '৪র্থ বাটন quick_reply');
    assert.equal(buttons[3].id, '.aincradhelp', '৫ম বাটন .aincradhelp (F1/B2)');
    assert.ok([...buttons[3].text].length <= 40, 'বাটন-টেক্সট ≤40 অক্ষর');
    assert.equal(buttons[4].type, 'cta_copy', '৫ম বাটন কপি');
});

test('APEX/6b: .grules ট্যাপ-পথ — ড্রয়ার-রো → গ্রুপ-রুলস কার্ড (ওনার-গেট নয়)', async () => {
    const gid = '120363011111111203@g.us';
    const sock = makeSock();
    cardCalls.length = 0;
    await grulesCmd(sock, gid, groupMsg(gid, '8801000000001@s.whatsapp.net', '.grules'));
    assert.equal(cardCalls.length, 1, 'সাধারণ মেম্বারের .grules-এ কার্ড যায় (ওনার-গেট নেই)');
    assert.ok(cardCalls[0].opts.body.includes('গ্রুপ রুলস'), 'গ্রুপ-রুলস বডি');
    assert.ok(cardCalls[0].opts.body.includes('স্প্যাম নয়'), 'রুল ১');
    assert.equal(cardCalls[0].opts.footer, FOOTER);
    // একই রুলস-টেক্সট — .grules আর .rules দুই রকম রুলস দেখায় না।
    const sock2 = makeSock();
    cardCalls.length = 0;
    await rulesCmd(sock2, gid, groupMsg(gid, '8801000000001@s.whatsapp.net', '.rules'));
    assert.equal(cardCalls.length, 1, '.rules-এও গ্রুপ-কার্ড যায় (main.js ব্রাঞ্চ, 4i)');
    const rulesBody = cardCalls[0].opts.body;
    cardCalls.length = 0;
    await grulesCmd(sock, gid, groupMsg(gid, '8801000000001@s.whatsapp.net', '.grules'));
    assert.equal(cardCalls[0].opts.body, rulesBody, '.grules আর .rules একই রুলস-টেক্সট দেখায়');
});

test('APEX/6c: H-1 গেট — নন-অ্যাডমিন `.welcome off` টগল বদলায় না; অ্যাডমিন পারে', async () => {
    const gid = '120363011111111204@g.us';
    setFeatures(gid, { welcome: true });
    const sock = makeSock();
    await welcomeCmd(sock, gid, groupMsg(gid, '8801000000001@s.whatsapp.net', '.welcome off'));
    assert.equal(features.get(`${gid}:welcome`), true, 'নন-অ্যাডমিন off-এও welcome ON-ই থাকে');
    assert.ok(sentTexts(sock).length >= 1, 'গেট-মেসেজ যায়');
    assert.ok(!sentTexts(sock).some((t) => t.includes('Welcome System is now OFF')),
        'নন-অ্যাডমিনকে OFF-কনফার্মেশন যায় না');
    // পজিটিভ-কন্ট্রোল: ফেক-অ্যাডমিন (0009) off করলে বন্ধ হয়, on করলে চালু হয়।
    const sock2 = makeSock();
    await welcomeCmd(sock2, gid, groupMsg(gid, ADMIN_JID, '.welcome off'));
    assert.equal(features.get(`${gid}:welcome`), false, 'অ্যাডমিন off করলে welcome OFF হয়');
    assert.ok(sentTexts(sock2).some((t) => t.includes('Welcome System is now OFF')), 'অ্যাডমিন OFF-কনফার্মেশন পায়');
    await welcomeCmd(sock2, gid, groupMsg(gid, ADMIN_JID, '.welcome on'));
    assert.equal(features.get(`${gid}:welcome`), true, 'অ্যাডমিন on করলে welcome ON হয়');
});

test('APEX/6d: উইকলি রিসেট — সোম ০০:০০ ঢাকা সীমানা + চ্যাম্পিয়ন আর্কাইভ + all-time অটুট', () => {
    // সীমানা (pure): ২০২৬-১২-০৭ সোমবার; ঢাকা ০০:০০ = UTC রবি ১৮:০০।
    assert.equal(growth.getCurrentWeekId(Date.UTC(2026, 11, 6, 17, 59, 59)), '2026-11-30', 'রবি ২৩:৫৯ ঢাকা — আগের সপ্তাহ');
    assert.equal(growth.getCurrentWeekId(Date.UTC(2026, 11, 6, 18, 0, 0)), '2026-12-07', 'সোম ০০:০০ ঢাকা — নতুন সপ্তাহ');
    const gid = '120363011111111201@g.us';
    const inviter = '8801000000009@s.whatsapp.net';
    for (let i = 1; i <= 3; i++) growth.recordInvite(gid, inviter, `88010000000${10 + i}@s.whatsapp.net`);
    assert.equal(growth.getInviteCount(gid, inviter), 3, 'all-time ৩');
    // স্টেট-ফাইলে সাপ্তাহিক বাকেট আগের সপ্তাহে বসিয়ে reload — lazy রিসেট ট্রিগার।
    const file = process.env.AINCRAD_GROWTH_DATA_FILE;
    const prevWeek = growth.getCurrentWeekId(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.groups[gid].weekly = { weekId: prevWeek, counts: { [inviter]: 3 } };
    raw.groups[gid].champions = [];
    fs.writeFileSync(file, JSON.stringify(raw, null, 2), 'utf8');
    growth.reload();
    assert.deepEqual(growth.getWeeklyLeaderboard(gid), [], 'নতুন সপ্তাহে সাপ্তাহিক বোর্ড শূন্য');
    const champ = growth.getChampion(gid);
    assert.ok(champ, 'গত সপ্তাহের চ্যাম্পিয়ন আর্কাইভে যায়');
    assert.equal(champ.weekId, prevWeek, 'আর্কাইভে আগের সপ্তাহের weekId');
    assert.equal(champ.jid, inviter, 'আর্কাইভে #১ ইনভাইটার');
    assert.equal(champ.count, 3, 'আর্কাইভে সপ্তাহের কাউন্ট');
    assert.equal(growth.getGroupTotal(gid), 3, 'all-time কাউন্ট রিসেট হয় না');
    assert.equal(growth.getInviteCount(gid, inviter), 3, 'ব্যক্তিগত all-time অটুট');
});

test('APEX/6e: goodbye কার্ড — composeGoodbye 1080×540 PNG, বাইরের API নেই', async () => {
    const avatar = await redAvatar();
    const out = await cardGen.composeGoodbye({ avatarBuffer: avatar, displayName: 'Farewell Test', memberNo: 42 });
    assert.ok(Buffer.isBuffer(out), 'goodbye ব্যানার Buffer ফেরে');
    const meta = await sharp(out).metadata();
    assert.equal(meta.width, 1080, 'goodbye চওড়া 1080');
    assert.equal(meta.height, 540, 'goodbye উঁচু 540');
    assert.equal(meta.format, 'png', 'goodbye PNG');
    const noAvatar = await cardGen.composeGoodbye({ avatarBuffer: null, displayName: 'No Dp', memberNo: 1 });
    assert.ok(Buffer.isBuffer(noAvatar), 'অ্যাভাটার ছাড়াও ফলব্যাক-লোগোতে goodbye হয়');
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'goodbye.js'), 'utf8');
    assert.ok(!src.includes('some-random-api.com/welcome'), 'goodbye-তে পুরনো বাইরের API-পথ নেই');
    assert.ok(src.includes('composeGoodbye'), 'goodbye Sharp-কম্পোজার ব্যবহার করে');
});

test('APEX/6f: ব্যানার-ডেলিভারি — ≤90KB JPEG পাস-থ্রু + SHA-256 ক্যাশ-হিট', async () => {
    // (ক) নেটিভ এনকোড: আসল ওয়েলকাম PNG → 1080×540 JPEG, ≤90KB।
    const avatar = await redAvatar();
    const banner = await cardGen.composeWelcome({ avatarBuffer: avatar, displayName: 'Banner Test', memberNo: 5 });
    assert.ok(Buffer.isBuffer(banner) && banner.length > 1000, 'ওয়েলকাম ব্যানার আছে');
    const jpeg = await encodeBufferToJpegNative(banner, 85);
    assert.ok(Buffer.isBuffer(jpeg), 'নেটিভ JPEG এনকোড হয়');
    assert.ok(jpeg.length <= 90 * 1024, `JPEG ${jpeg.length} বাইট — 90KB-র ভেতরে`);
    assert.deepEqual(jpeg.subarray(0, 2), Buffer.from([0xff, 0xd8]), 'JPEG ম্যাজিক-বাইট');
    const jm = await sharp(jpeg).metadata();
    assert.equal(jm.width, 1080, 'নেটিভ রেজোলিউশন ধরে রাখে (720×400-এ নামে না)');
    assert.equal(jm.height, 540);
    assert.equal(jm.format, 'jpeg');
    // (খ) >90KB ইনপুটেও নেটিভ-পথ: প্যাটার্ন-PNG → ≤90KB JPEG, 1080×540।
    const bigPng = await patternPng();
    assert.ok(bigPng.length > 90 * 1024, `টেস্ট-ইনপুট 90KB-র বেশি: ${bigPng.length}`);
    const bigJpeg = await encodeBufferToJpegNative(bigPng, 85);
    assert.ok(Buffer.isBuffer(bigJpeg) && bigJpeg.length <= 90 * 1024, '>90KB PNG-ও নেটিভ JPEG-এ ≤90KB হয়');
    const bm = await sharp(bigJpeg).metadata();
    assert.equal(bm.width, 1080);
    assert.equal(bm.height, 540);
    assert.equal(await encodeBufferToJpegNative(Buffer.from('not-an-image'), 85), null, 'বাজে বাফারে null');
    // (গ) আপলোড-ক্যাশ: একই বাইট দ্বিতীয়বার আপলোড হয় না (SHA-256 কি)।
    const sock = makeUploadSock();
    const r1 = await getOrUploadImageHeader(sock, banner, 'apex6f');
    assert.ok(r1, 'প্রথম আপলোডে imageMessage আসে');
    assert.equal(sock.uploadCount(), 1, 'প্রথমবার ১ আপলোড');
    const r2 = await getOrUploadImageHeader(sock, banner, 'apex6f');
    assert.equal(r2, r1, 'একই বাইটে ক্যাশড অবজেক্টই ফেরে');
    assert.equal(sock.uploadCount(), 1, 'দ্বিতীয়বার আপলোড হয় না');
    const r3 = await getOrUploadImageHeader(sock, bigPng, 'apex6f-big');
    assert.ok(r3, '>90KB ব্যানারও নেটিভ-JPEG পথে আপলোড হয়');
    assert.equal(sock.uploadCount(), 2, 'ভিন্ন বাইটে নতুন আপলোড হয়');
    const r4 = await getOrUploadImageHeader(sock, bigPng, 'apex6f-big');
    assert.equal(r4, r3, 'বড় ব্যানারেও ক্যাশ-হিট');
    assert.equal(sock.uploadCount(), 2, 'বড় ব্যানারের দ্বিতীয়বারেও আপলোড হয় না');
    const beSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'buttonEngine.js'), 'utf8');
    assert.ok(beSrc.includes("createHash('sha256')"), 'ক্যাশ-কি SHA-256 হ্যাশ থেকে আসে');
});

test('APEX/6g: অ্যান্টি-রেইড — ১৬ জয়েন → চাঙ্ক-কার্ড + ওনার অ্যালার্ট, কেউ হারায় না', async () => {
    const gid = '120363011111111205@g.us';
    const inviter = '8801000000009@s.whatsapp.net';
    setFeatures(gid, { welcome: true, growth: true });
    const sock = makeSock();
    cardCalls.length = 0;
    const participants = [];
    for (let i = 1; i <= 16; i++) participants.push(`8801000000${100 + i}@s.whatsapp.net`);
    const handled = await welcomeHandler.handleParticipantUpdate(sock, {
        id: gid, action: 'add', participants, author: inviter
    });
    assert.equal(handled, true, '১৬ জনের add হ্যান্ডল হয়');
    // ৩.৫s ব্যাচ-টাইমার + ২ কার্ডের কম্পোজিট — নির্দিষ্ট ৩.৬s নয়,
    // কার্ড-সংখ্যা দেখে পোল করো (মেশিন-ধীরতায় রেস নয়)।
    for (let i = 0; i < 80 && cardCalls.length < 2; i++) {
        await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(cardCalls.length, 2, '১৬ জনে ২ কার্ড (১৫ + ১)');
    const mentions = cardCalls.flatMap((c) => c.opts.mentions || []);
    assert.equal(mentions.length, 16, '১৬ মেনশন — কেউ বাদ যায় না');
    assert.equal(new Set(mentions).size, 16, 'মেনশন সব আলাদা');
    const ownerAlert = sock.sent.find((m) => m.jid === '8801869332798@s.whatsapp.net');
    assert.ok(ownerAlert, 'ওনারকে রেইড-সতর্কতা DM যায়');
    assert.ok((ownerAlert.content.text || '').includes('16'), 'অ্যালার্টে জয়েন-সংখ্যা ১৬');
    assert.ok(!sock.sent.some((m) => (m.content.text || '').includes('আরও `')),
        '১৬ জনে ওভারফ্লো-লাইন নেই (৭৫-এর ভেতরে)');
    assert.equal(growth.getInviteCount(gid, inviter), 16, 'ইনভাইটার-কাউন্ট ১৬');
});

test('APEX/6g2: ডিডুপ-Map বাউন্ডেড — ৫০০ ক্যাপের বেশি এন্ট্রি জমে না', () => {
    const gid = '120363011111111206@g.us';
    for (let i = 0; i < 505; i++) {
        assert.equal(welcomeHandler.isDuplicateJoin(gid, `8801000000${300 + i}@s.whatsapp.net`), false, `জয়েন ${i} প্রথমবার ডুপ্লিকেট নয়`);
    }
    // ক্যাপ ছাড়ালে সবচেয়ে পুরনো এন্ট্রি উচ্ছেদ হয় — প্রথম জয়েনার আবার "নতুন"।
    assert.equal(welcomeHandler.isDuplicateJoin(gid, '8801000000300@s.whatsapp.net'), false, '৫০০-ক্যাপে পুরনো এন্ট্রি উচ্ছেদ হয়');
    const src = fs.readFileSync(path.join(APP_ROOT, 'lib', 'group', 'welcomeHandler.js'), 'utf8');
    assert.ok(src.includes('MAX_DUP_GUARD = 500'), 'ডিডুপ-ক্যাপ ৫০০ পিন');
});

test('APEX/6h: once-only গার্ড — বুট-স্ক্যান দ্বিতীয়বার চলে না; অ্যাডমিন OFF কখনো অটো-ON নয়', async () => {
    // 5g-তে স্ক্যান একবার চলেছে — দ্বিতীয় কল alreadyDone।
    const again = await welcomeHandler.scanAincradGroups(makeSock());
    assert.equal(again.alreadyDone, true, 'বুট-স্ক্যান একবারই চলে');
    assert.equal(again.scanned, 0, 'দ্বিতীয়বার স্ক্যান ০');
    assert.equal(again.enabled, 0, 'দ্বিতীয়বার এনাবল ০');
    // সোর্স-গার্ড: অটো-এনাবল { auto: true } দিয়ে যায় + অ্যাডমিন-ব্লক
    // থাকলে addWelcome স্কিপ হয় (T8/m-1 — lib/index.js-এর ব্লক-চেক)।
    const whSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'group', 'welcomeHandler.js'), 'utf8');
    assert.ok(whSrc.includes('{ auto: true }'), 'স্ক্যান অটো-ফ্ল্যাগ দিয়ে এনাবল করে');
    assert.ok(whSrc.includes("isAincradAutoEnableBlocked(jid, 'welcome')"), 'অ্যাডমিন-OFF ব্লক চেক করা হয়');
    const idxSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'index.js'), 'utf8');
    assert.ok(idxSrc.includes('disabledByAdmin'), 'lib/index.js-এ অ্যাডমিন-OFF মার্কার আছে');
    assert.ok(idxSrc.includes('opts.auto && rec.disabledByAdmin[feature]'), 'অটো-পথ ব্লকড ফিচার ছুঁতে পারে না');
});

test('APEX/6i: ইন-কার্ড চেকলিস্ট — .intro দেওয়া থাকলে ✅, না থাকলে ⬜', () => {
    const base = {
        groupName: 'AINCRAD MODE', greeting: 'শুভ সকাল',
        joiners: [{ jid: '8801000000001@s.whatsapp.net' }], total: 10,
        inviterName: null, inviterCount: 0, inviterRank: null
    };
    const done = welcomeHandler.buildWelcomeBody({ ...base, checklist: { intro: true } });
    assert.ok(done.includes('✅ `.intro` দিয়ে প্রোফাইল দাও'), 'intro দেওয়া থাকলে চেক');
    const todo = welcomeHandler.buildWelcomeBody({ ...base, checklist: { intro: false } });
    assert.ok(todo.includes('⬜ `.intro` দিয়ে প্রোফাইল দাও'), 'intro না থাকলে খালি বাক্স');
    const unknown = welcomeHandler.buildWelcomeBody({ ...base, checklist: null });
    assert.ok(unknown.includes('⬜ `.intro` দিয়ে প্রোফাইল দাও'), 'ব্যাচে/অজানা অবস্থায় গাইড হিসেবে ⬜');
    for (const b of [done, todo, unknown]) {
        assert.ok(b.includes('📋 *নতুন মেম্বার চেকলিস্ট*'), 'চেকলিস্ট-শিরোনাম থাকে');
        assert.ok(b.includes('⬜ ডাউনলোড হাব থেকে মড নাও'), 'চেকলিস্টে ডাউনলোড-ধাপ');
        assert.ok(b.includes('⬜ সেটআপ ভিডিও দেখো'), 'চেকলিস্টে ভিডিও-ধাপ');
        assert.ok(b.includes('⬜ ১ জন বন্ধুকে ইনভাইট করো'), 'চেকলিস্টে ইনভাইট-ধাপ');
    }
});

test('APEX/6j: canonical JID — `:সাফিক্স`-PN দিয়ে `.intro` → bare-PN প্রোফাইল মেলে (M-2)', () => {
    const gid = '120363011111111207@g.us';
    const suffixed = '8801000000001:47@s.whatsapp.net';
    const bare = '8801000000001@s.whatsapp.net';
    const res = growth.recordIntro(gid, suffixed, { name: 'Canon User', phone: '01811111111', root: 'Root', uid: 'UIDC1' });
    assert.equal(res.ok, true, 'সাফিক্স-JID-তে প্রোফাইল সেভ হয়');
    const found = growth.getProfile(gid, bare);
    assert.ok(found, ':47-সাফিক্সে সেভ করা প্রোফাইল bare-PN-তে মেলে');
    assert.equal(found.uid, 'UIDC1');
    assert.equal(found.name, 'Canon User');
    // ইনভাইট-কাউন্টও এক বাকেটে: সাফিক্স-ইনভাইটার = bare-ইনভাইটার।
    const r = growth.recordInvite(gid, '8801000000009:12@s.whatsapp.net', '8801000000002@s.whatsapp.net');
    assert.equal(r.counted, true, 'সাফিক্স-ইনভাইটার ইনভাইট গোনা হয়');
    assert.equal(growth.getInviteCount(gid, '8801000000009@s.whatsapp.net'), 1, 'সাফিক্স-ইনভাইট bare-কিতে গোনা হয়');
    // LID-পরিচয় (ম্যাপিং ছাড়া) ভুল PN-এ মেশে না — fail-closed।
    const lidRes = growth.recordIntro(gid, '123456789@lid', { name: 'Lid User', phone: '', root: '', uid: 'UIDLID' });
    assert.equal(lidRes.ok, true);
    assert.equal(growth.getProfile(gid, '123456789@lid').uid, 'UIDLID', 'LID-প্রোফাইল LID-কিতেই থাকে');
    assert.equal(growth.getProfile(gid, '123456789@s.whatsapp.net'), null, 'LID ভুল PN-কিতে যায় না');
});

test('APEX/6k: getGroupTotal — সব ইনভাইটারের সঠিক যোগফল (m-2)', () => {
    const gid = '120363011111111208@g.us';
    const a = '8801000000009@s.whatsapp.net';
    const b = '8801000000008@s.whatsapp.net';
    growth.recordInvite(gid, a, '8801000000001@s.whatsapp.net');
    growth.recordInvite(gid, a, '8801000000002@s.whatsapp.net');
    growth.recordInvite(gid, b, '8801000000003@s.whatsapp.net');
    assert.equal(growth.getGroupTotal(gid), 3, '২ + ১ = ৩');
    assert.equal(growth.getInviteCount(gid, a), 2, 'ইনভাইটার A-র ২');
    assert.equal(growth.getInviteCount(gid, b), 1, 'ইনভাইটার B-র ১');
    assert.equal(growth.getGroupTotal('120363011111111209@g.us'), 0, 'খালি গ্রুপে ০');
});

test('APEX/6l: prewarm রিট্রাই — প্রথম প্রি-ওয়ার্ম ব্যর্থ হলে পরের কল আবার চেষ্টা করে (m-5)', () => {
    // আলাদা প্রসেসে: sharp-কে প্রথম কলে ব্যর্থ করানো হয় (লোড-টাইম
    // প্রি-ওয়ার্মই ব্যর্থ হয়); রিট্রাই না থাকলে prewarmBase() null
    // ফিরত — সফল Buffer মানেই ব্যর্থতা ক্যাশে হয়নি।
    const script = [
        "const req = require('module').createRequire(process.cwd() + '/package.json');",
        "const realSharp = req('sharp');",
        'let calls = 0;',
        "function fakeSharp(...a) { if (calls++ === 0) throw new Error('simulated sharp failure'); return realSharp(...a); }",
        "const resolved = req.resolve('sharp');",
        "require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: fakeSharp, children: [] };",
        "const cardGen = req('./lib/group/welcomeCardGen');",
        '(async () => {',
        '  await new Promise((r) => setTimeout(r, 50));',
        '  const out = await cardGen.prewarmBase();',
        "  if (!Buffer.isBuffer(out)) { console.log('RETRY-FAIL'); process.exit(1); }",
        "  console.log('RETRY-OK');",
        '})();'
    ].join('\n');
    const out = execFileSync(process.execPath, ['-e', script], { cwd: APP_ROOT, encoding: 'utf8' });
    assert.ok(out.includes('RETRY-OK'), 'ব্যর্থ প্রি-ওয়ার্মের পর রিট্রাই সফল: ' + out);
    // ইন-প্রসেস: সফল প্রি-ওয়ার্ম ক্যাশড — দ্বিতীয় কল একই বাফার দেয়।
    return cardGen.prewarmBase().then((b1) => cardGen.prewarmBase().then((b2) => {
        assert.ok(Buffer.isBuffer(b1), 'প্রি-ওয়ার্ম Buffer');
        assert.equal(b2, b1, 'সফল প্রি-ওয়ার্ম ক্যাশড (একই অবজেক্ট)');
    }));
});

test('APEX/6m: news ১০০০-ক্যাপ + lastBroadcast — লম্বা নিউজ ছেঁটে যায়, নো-আর্গে শেষটা দেখায়', async () => {
    const gid = '120363011111111210@g.us';
    const longNews = 'অ'.repeat(1500);
    const ownerMsg = groupMsg(gid, '8801869332798@s.whatsapp.net', '.aincradnews ' + longNews, { fromMe: true });
    cardCalls.length = 0;
    await aincradnewsCmd(makeSock(), gid, ownerMsg, longNews);
    assert.equal(cardCalls.length, 1, 'ওনারের নিউজে কার্ড যায়');
    const body = cardCalls[0].opts.body;
    const newsPart = body.split('\n\n')[1];
    assert.equal(newsPart.length, 1000, 'নিউজ-বডি ঠিক ১০০০ অক্ষরে কাটা হয়');
    assert.equal(aincradnewsCmd.MAX_NEWS_CHARS, 1000, 'ক্যাপ-ধ্রুবক ১০০০');
    // নো-আর্গ: শেষ ব্রডকাস্ট (ছাঁটা ১০০০ অক্ষর) দেখায় — নতুন কার্ড নয়।
    const sock2 = makeSock();
    await aincradnewsCmd(sock2, gid, groupMsg(gid, '8801869332798@s.whatsapp.net', '.aincradnews', { fromMe: true }), '');
    assert.equal(cardCalls.length, 1, 'নো-আর্গে নতুন কার্ড যায় না');
    const last = sentTexts(sock2).find((t) => t.includes('শেষ ব্রডকাস্ট'));
    assert.ok(last, 'শেষ ব্রডকাস্ট দেখানো হয়');
    assert.ok(last.includes('অ'.repeat(100)), 'ছাঁটা নিউজ-টেক্সটই দেখায়');
    assert.ok(!last.includes('অ'.repeat(1001)), '১০০০-এর বেশি অক্ষর দেখায় না');
});

test('APEX/6n: squad ৫০-ক্যাপ — ৫৫ প্রোফাইলে ৫০ দেখায় + "আরও ৫ জন"', () => {
    const squad = [];
    for (let i = 1; i <= 55; i++) {
        squad.push({ jid: `8801000000${100 + i}@s.whatsapp.net`, name: `Member ${i}`, root: 'Root', uid: `UID${i}` });
    }
    const text = squadCmd.buildSquadText(squad);
    assert.ok(text.includes('55 জন প্রোফাইল দেওয়া মেম্বার'), 'হেডারে মোট ৫৫');
    assert.ok(text.includes('Member 50'), '৫০তম জন দেখায়');
    assert.ok(!text.includes('Member 51'), '৫১তম জন কাটা হয়');
    assert.ok(text.includes('…আরও 5 জন প্রোফাইল দিয়েছেন।'), 'বাকিদের লাইন');
    assert.equal(squadCmd.MAX_SQUAD_SHOWN, 50, 'ক্যাপ-ধ্রুবক ৫০');
    const empty = squadCmd.buildSquadText([]);
    assert.ok(empty.includes('এখনো কেউ প্রোফাইল দেননি'), 'খালি স্কোয়াডে গাইড-লাইন');
});

test('APEX/6o: `.intro` লেবেল — "প্রোফাইল সেভ হয়েছে", কোথাও VERIFIED নেই', async () => {
    const gid = '120363011111111211@g.us';
    const sender = '8801000000001@s.whatsapp.net';
    const sock = makeSock();
    await introCmd(sock, gid, groupMsg(gid, sender, '.intro নাম: Label User | ফোন: 01811111111 | Root/Non-Root: Root | UID: UIDL1'), 'নাম: Label User | ফোন: 01811111111 | Root/Non-Root: Root | UID: UIDL1');
    const texts = sentTexts(sock);
    assert.ok(texts.some((t) => t.includes('প্রোফাইল সেভ হয়েছে')), 'কনফার্মেশন-লেবেল "প্রোফাইল সেভ হয়েছে"');
    assert.ok(!texts.some((t) => /VERIFIED/i.test(t)), 'কোনো VERIFIED দাবি নেই');
    assert.ok(introCmd.buildSavedText({ name: 'X', uid: 'U1', root: 'Root' }).includes('প্রোফাইল সেভ হয়েছে'), 'buildSavedText-এও একই লেবেল');
    const introSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'intro.js'), 'utf8');
    assert.ok(!introSrc.includes('VERIFIED MEMBER'), 'intro.js-এ VERIFIED MEMBER স্ট্রিং নেই');
    const handlerSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'group', 'welcomeHandler.js'), 'utf8');
    assert.ok(!handlerSrc.includes('VERIFIED MEMBER'), 'welcomeHandler-এও VERIFIED MEMBER স্ট্রিং নেই');
});
