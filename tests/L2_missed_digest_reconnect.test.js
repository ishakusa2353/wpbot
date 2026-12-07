'use strict';
/**
 * Maya L2 — মিসড-মেসেজ রিকানেক্ট DM (SHOTFIX, MANIFEST §L2)।
 *
 * কভার করে (node:test, tmp-dir isolation, কোনো লাইভ নেটওয়ার্ক/WhatsApp নেই):
 *  (1) P2 ফুল-টেক্সট বিল্ডার — 2টি মিসড মেসেজ → দুটোর টেক্সট + কাউন্ট,
 *      ডেলিভারির পর দ্বিতীয় build '' (একবারই ডেলিভারি)।
 *  (2) খালি digest → '' (শূন্য send)।
 *  (3) নতুন কিছু ছাড়া দ্বিতীয় reconnect → take খালি → শূন্য send।
 *  (4) send ব্যর্থতা (null retryable / {blocked:true} CAPPED / throw) →
 *      take-then-restore-এ কিউ অপরিবর্তিত, তারপর সফলতায় clear।
 *  (5) গ্রুপ miss-এ কোনো লিংক লিক নয় — ইনভাইট URL → [লিংক], @g.us নেই।
 *  (6) P3 — take-এর পরে রেকর্ড হওয়া 3য় এন্ট্রি restore-এ বাঁচে।
 *  (7) isDeliveredSendResult প্রেডিকেট — শুধু key.id-ই delivered।
 *  (8) 30-লাইন ক্যাপ + "…আরও Nটি"।
 *  (9) সোর্স-রিজিয়ন: index.js reconnect sender-এ take/restore +
 *      delivered-গেট; chatbot.js / ownerAgent.js resume-পথেও একই গেট;
 *      sub-session-এ কোনো digest-ফ্লাশ নেই (tenant-isolation)।
 *
 * index.js require করলে বট বুট হয় — তাই sender-এর আচরণ MemoryEngine
 * API (take/restore/build) + প্রেডিকেট দিয়ে আচরণগতভাবে, আর index.js-এর
 * ওয়্যারিং সোর্স-রিজিয়ন assertion দিয়ে যাচাই করা হয় (U1 প্যাটার্ন)।
 *
 * Run: node tests/L2_missed_digest_reconnect.test.js (exit 0 = all pass)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { MemoryEngine } = require('../lib/memoryEngine');
const mayaCore = require('../lib/mayaCore');

const INDEX_SRC = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const CHATBOT_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');
const OWNER_AGENT_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'ownerAgent.js'), 'utf8');
const SESSION_MGR_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'sessionManager.js'), 'utf8');

function tmpDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-l2-'));
    t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
    return dir;
}

function freshEngine(t) {
    const dir = tmpDir(t);
    return new MemoryEngine({
        profilesFile: path.join(dir, 'memory_profiles.json'),
        sessionsFile: path.join(dir, 'memory_sessions.json'),
        missedDigestFile: path.join(dir, 'missed_digest.json')
    });
}

const DM = '8801700000001@s.whatsapp.net';
const DM2 = '8801700000002@s.whatsapp.net';
const GROUP = '120363012345678901@g.us';

/** index.js-এর sendMissedDigestOnReconnect-এর সিদ্ধান্ত-প্রবাহের হুবহু মডেল। */
function simulateReconnectSend(eng, sendResult) {
    const snapshot = eng.takeMissedDigestEntries();
    const text = eng.buildMissedDigestFullText('reconnect', snapshot);
    if (!text) {
        eng.restoreMissedEntries(snapshot);
        return { sent: false, text: '' };
    }
    if (sendResult instanceof Error) {
        eng.restoreMissedEntries(snapshot);
        return { sent: false, text };
    }
    const delivered = mayaCore.isDeliveredSendResult(sendResult);
    if (!delivered) eng.restoreMissedEntries(snapshot);
    return { sent: delivered, text };
}

// --- P2: ফুল-টেক্সট বিল্ডার -------------------------------------------------

test('L2-P2: 2টি মিসড মেসেজ → দুটোর টেক্সট + কাউন্ট; clear-এর পর দ্বিতীয় build খালি', (t) => {
    const eng = freshEngine(t);
    eng.recordMissedTurn(DM, { text: 'বস, কালকের মিটিংটা কখন?', senderName: 'Humayra' });
    eng.recordMissedTurn(DM, { text: 'আর একটা কথা ছিল', senderName: 'Humayra' });
    const text = eng.buildMissedDigestFullText('reconnect');
    assert.ok(text.includes('মিসড মেসেজ ডাইজেস্ট'), 'হেডার নেই');
    assert.ok(text.includes('(রিকানেক্ট)'), 'রিকানেক্ট প্রসঙ্গ নেই');
    assert.ok(text.includes('বস, কালকের মিটিংটা কখন?'), 'প্রথম মেসেজের টেক্সট নেই');
    assert.ok(text.includes('আর একটা কথা ছিল'), 'দ্বিতীয় মেসেজের টেক্সট নেই');
    assert.ok(text.includes('২টি'), 'কাউন্ট (২টি) নেই');
    assert.ok(text.includes('মোট: ২টি মেসেজ'), 'মোট-লাইন নেই');
    // ডেলিভারির পর clear → দ্বিতীয় build খালি (একবারই ডেলিভারি)।
    eng.clearMissedDigest();
    assert.equal(eng.buildMissedDigestFullText('reconnect'), '');
    assert.equal(eng.buildMissedDigestText('reconnect'), '');
});

test('L2-P2: খালি digest → ফুল-টেক্সট ও সামারি দুটোই খালি (শূন্য send)', (t) => {
    const eng = freshEngine(t);
    assert.equal(eng.buildMissedDigestFullText('reconnect'), '');
    assert.equal(eng.buildMissedDigestText('reconnect'), '');
    assert.equal(eng.getMissedDigest().total, 0);
});

test('L2-P2: 30-লাইন ক্যাপ — 35 এন্ট্রিতে 30 লাইন + "…আরও ৫টি"', (t) => {
    const eng = freshEngine(t);
    for (let c = 0; c < 7; c += 1) {
        for (let i = 0; i < 5; i += 1) {
            eng.recordMissedTurn(`88017000000${10 + c}@s.whatsapp.net`, { text: `চ্যাট${c} মেসেজ${i}`, senderName: `বন্ধু${c}` });
        }
    }
    assert.equal(eng.getMissedDigest().total, 35);
    const text = eng.buildMissedDigestFullText('reconnect');
    const entryLines = text.split('\n').filter((l) => /^\s+\d{2}:\d{2} /.test(l));
    assert.equal(entryLines.length, 30, `এন্ট্রি-লাইন 30 হওয়ার কথা, পাওয়া গেল ${entryLines.length}`);
    assert.ok(text.includes('…আরও ৫টি'), 'অবশিষ্ট-কাউন্ট লাইন নেই');
    assert.ok(text.includes('মোট: ৩৫টি মেসেজ'), 'মোট-লাইন 35 দেখায় না');
});

// --- P1: ব্যর্থ send-এ কিউ বাঁচে ------------------------------------------------

test('L2-P1: সফল send (key.id) → কিউ clear; দ্বিতীয় reconnect-এ কিছু নেই', (t) => {
    const eng = freshEngine(t);
    eng.recordMissedTurn(DM, { text: 'হ্যালো বস', senderName: 'Humayra' });
    eng.recordMissedTurn(DM2, { text: 'মিটিং কনফার্ম?', senderName: 'Ripon' });
    const r1 = simulateReconnectSend(eng, { key: { id: 'ABC123', remoteJid: '8801700000099@s.whatsapp.net' } });
    assert.equal(r1.sent, true, 'key.id থাকলে delivered হওয়ার কথা');
    assert.ok(r1.text.includes('হ্যালো বস') && r1.text.includes('মিটিং কনফার্ম?'));
    assert.equal(eng.getMissedDigest().total, 0, 'সফল send-এর পর কিউ খালি হওয়ার কথা');
    // নতুন কিছু ছাড়া দ্বিতীয় reconnect → শূন্য send।
    const r2 = simulateReconnectSend(eng, { key: { id: 'DEF456' } });
    assert.equal(r2.sent, false);
    assert.equal(r2.text, '');
});

test('L2-P1: ব্যর্থ send-এ কিউ অপরিবর্তিত — null (retryable), {blocked:true} (CAPPED), throw', (t) => {
    const eng = freshEngine(t);
    eng.recordMissedTurn(DM, { text: 'জরুরি মেসেজ এক', senderName: 'Humayra' });
    eng.recordMissedTurn(DM, { text: 'জরুরি মেসেজ দুই', senderName: 'Humayra' });

    // (a) retryable এরর → safeSend null ফেরে (outbox-এ যায়)।
    const ra = simulateReconnectSend(eng, null);
    assert.equal(ra.sent, false, 'null-এ delivered হওয়ার কথা নয়');
    assert.equal(eng.getMissedDigest().total, 2, 'null-এর পর কিউ বাঁচার কথা');

    // (b) CAPPED গেট → {blocked:true}, throw ছাড়া।
    const rb = simulateReconnectSend(eng, { blocked: true, reason: 'capped' });
    assert.equal(rb.sent, false, '{blocked:true}-এ delivered হওয়ার কথা নয়');
    assert.equal(eng.getMissedDigest().total, 2, 'blocked-এর পর কিউ বাঁচার কথা');

    // (c) non-retryable throw।
    const rc = simulateReconnectSend(eng, new Error('boom'));
    assert.equal(rc.sent, false);
    assert.equal(eng.getMissedDigest().total, 2, 'throw-এর পর কিউ বাঁচার কথা');

    // তারপর সফলতা → clear।
    const rd = simulateReconnectSend(eng, { key: { id: 'OK789' } });
    assert.equal(rd.sent, true);
    assert.equal(eng.getMissedDigest().total, 0);
});

test('L2-P1: isDeliveredSendResult — শুধু key.id-ই delivered', () => {
    assert.equal(mayaCore.isDeliveredSendResult(null), false);
    assert.equal(mayaCore.isDeliveredSendResult(undefined), false);
    assert.equal(mayaCore.isDeliveredSendResult({ blocked: true }), false);
    assert.equal(mayaCore.isDeliveredSendResult({}), false);
    assert.equal(mayaCore.isDeliveredSendResult({ key: {} }), false);
    assert.equal(mayaCore.isDeliveredSendResult({ key: { id: '' } }), false);
    assert.equal(mayaCore.isDeliveredSendResult({ key: { id: '3EB0ABC' } }), true);
});

// --- P3: atomic take-then-restore ----------------------------------------------

test('L2-P3: take-এর পরে রেকর্ড হওয়া 3য় এন্ট্রি restore-এ বাঁচে (merge, হারায় না)', (t) => {
    const eng = freshEngine(t);
    eng.recordMissedTurn(DM, { text: 'প্রথম', senderName: 'Humayra' });
    eng.recordMissedTurn(DM, { text: 'দ্বিতীয়', senderName: 'Humayra' });
    const snapshot = eng.takeMissedDigestEntries();
    assert.equal(eng.getMissedDigest().total, 0, 'take-এর পর কিউ খালি হওয়ার কথা');
    // build→send→clear-এর মাঝে আসা নতুন মিসড মেসেজ (পুরনো peek-then-clear
    // এটাকে মুছে ফেলত)।
    eng.recordMissedTurn(DM, { text: 'তৃতীয় — মাঝখানে এসেছে', senderName: 'Humayra' });
    const restored = eng.restoreMissedEntries(snapshot);
    assert.equal(restored, 2);
    assert.equal(eng.getMissedDigest().total, 3, 'restore-এ 3য় এন্ট্রি হারানোর কথা নয়');
    const text = eng.buildMissedDigestFullText();
    assert.ok(text.includes('প্রথম') && text.includes('দ্বিতীয়') && text.includes('তৃতীয় — মাঝখানে এসেছে'));
    // ডাবল-restore ডুপ্লিকেট বানায় না।
    assert.equal(eng.restoreMissedEntries(snapshot), 0, 'একই snapshot দ্বিতীয়বার restore করলে 0 ফেরার কথা');
    assert.equal(eng.getMissedDigest().total, 3);
});

// --- P2: লিংক লিক নয় ----------------------------------------------------------

test('L2-P2: গ্রুপ miss-এ ইনভাইট লিংক → [লিংক]; @g.us / URL DM-এ যায় না', (t) => {
    const eng = freshEngine(t);
    eng.ensureProfile(GROUP, { groupSubject: 'Dakhil 27 Batch', isGroup: true });
    eng.recordMissedTurn(GROUP, {
        text: 'জয়েন করো https://chat.whatsapp.com/ABC123xyz এই গ্রুপে',
        senderName: 'Rahim'
    });
    eng.recordMissedTurn(GROUP, { text: 'আরো দেখো www.example.com/page এটা', senderName: 'Rahim' });
    const text = eng.buildMissedDigestFullText('reconnect');
    assert.ok(text.includes('Dakhil 27 Batch'), 'গ্রুপ display name থাকার কথা');
    assert.ok(!text.includes('chat.whatsapp.com'), 'ইনভাইট URL লিক হয়েছে');
    assert.ok(!text.includes('ABC123xyz'), 'ইনভাইট কোড লিক হয়েছে');
    assert.ok(!text.includes('www.example.com'), 'www URL লিক হয়েছে');
    assert.ok(!text.includes('@g.us'), '@g.us JID লিক হয়েছে');
    assert.ok(text.includes('[লিংক]'), 'URL-এর জায়গায় [লিংক] থাকার কথা');
    assert.ok(text.includes('২টি'), 'গ্রুপ কাউন্ট (২টি) থাকার কথা');
});

test('L2-P2: নামহীন গ্রুপ প্রোফাইলেও JID লিক নয় — শুধু সংখ্যার অংশ', (t) => {
    const eng = freshEngine(t);
    eng.recordMissedTurn(GROUP, { text: 'হ্যালো', senderName: 'কেউ' });
    const text = eng.buildMissedDigestFullText('reconnect');
    assert.ok(!text.includes('@g.us'), 'নামহীন গ্রুপেও @g.us লিক হয়েছে');
    assert.ok(!text.includes('@s.whatsapp.net'), '@s.whatsapp.net লিক হয়েছে');
});

// --- সোর্স-রিজিয়ন: ওয়্যারিং ---------------------------------------------------

function region(src, startMarker, endMarker, label) {
    const s = src.indexOf(startMarker);
    assert.ok(s >= 0, `${label}: শুরু-মার্কার পাওয়া যায়নি`);
    const e = endMarker ? src.indexOf(endMarker, s + startMarker.length) : src.length;
    assert.ok(e > s, `${label}: শেষ-মার্কার পাওয়া যায়নি`);
    return src.slice(s, e);
}

test('L2-WIRING: index.js reconnect sender — take/restore + delivered-গেট + ROOT টার্গেট', () => {
    const sender = region(INDEX_SRC, 'async function sendMissedDigestOnReconnect(sock)', 'async function startPrimeMonirBot()', 'reconnect-sender');
    assert.ok(sender.includes('takeMissedDigestEntries'), 'take-then-restore নেই');
    assert.ok(sender.includes('buildMissedDigestFullText'), 'ফুল-টেক্সট বিল্ডার কল নেই');
    assert.ok(sender.includes('isDeliveredSendResult'), 'delivered-গেট নেই');
    assert.ok(sender.includes('restoreMissedEntries'), 'ব্যর্থতায় restore নেই');
    assert.ok(sender.includes('ROOT_OWNER_NUM'), 'টার্গেট ROOT_OWNER_NUM নয়');
    assert.ok(!sender.includes('getOwnerJid('), 'টার্গেট session-relative getOwnerJid হওয়ার কথা নয়');
    // আনচেকড clear নেই — clear শুধু !tookEntries শাখায় (legacy ফলব্যাক)।
    const clears = (sender.match(/clearMissedDigest\?\.?\(\)/g) || []).length;
    assert.equal(clears, 1, `clearMissedDigest ঠিক 1 বার (legacy ফলব্যাক শাখায়) থাকার কথা, পাওয়া গেল ${clears}`);
    // কল সাইট: _primeConnHandler-এ connection === 'open' ব্রাঞ্চে, ঠিক একবার।
    const calls = (INDEX_SRC.match(/sendMissedDigestOnReconnect\(primeSock\)/g) || []).length;
    assert.equal(calls, 1, 'open-ব্রাঞ্চে কল ঠিক 1 বার থাকার কথা');
    assert.ok(INDEX_SRC.includes("await sendMissedDigestOnReconnect(primeSock).catch(() => {})"), 'open-ব্রাঞ্চের .catch গার্ড নেই');
});

test('L2-WIRING: resume-পথের দুই sender-এও delivered-গেট (একই বাগ-ক্লাস)', () => {
    const cb = region(CHATBOT_SRC, 'async function sendMissedDigestToOwner(sock)', 'function buildExecutiveReportWithDigest', 'chatbot-sender');
    assert.ok(cb.includes('isDeliveredSendResult'), 'chatbot.js-এ delivered-গেট নেই');
    assert.ok(cb.includes('if (!delivered) return'), 'chatbot.js-এ ব্যর্থতায় early-return নেই');
    const oa = region(OWNER_AGENT_SRC, 'async sendMissedDigestIfAny(', 'async executeSendAction(', 'ownerAgent-sender');
    assert.ok(oa.includes('isDeliveredSendResult'), 'ownerAgent.js-এ delivered-গেট নেই');
    assert.ok(oa.includes('if (!delivered) return'), 'ownerAgent.js-এ ব্যর্থতায় early-return নেই');
});

test('L2-WIRING: sub-session reconnect digest ফ্লাশ করে না (tenant-isolation)', () => {
    assert.ok(!SESSION_MGR_SRC.includes('missedDigest'), 'sessionManager.js-এ missedDigest রেফারেন্স থাকার কথা নয়');
    assert.ok(!SESSION_MGR_SRC.includes('MissedDigest'), 'sessionManager.js-এ MissedDigest রেফারেন্স থাকার কথা নয়');
    assert.ok(!SESSION_MGR_SRC.includes('sendMissedDigestOnReconnect'), 'sub-session হ্যান্ডলারে reconnect sender থাকার কথা নয়');
});
