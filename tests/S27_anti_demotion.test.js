'use strict';
/**
 * Maya Final Directive §1 — D1-3 anti-demotion (S27, plan T-4-এর অংশ)।
 *
 * যাচাই করে:
 *  - addSudo: root (ফোন/jid/LID/bare নম্বর — সব রূপ) → false, তালিকায় ঢোকে না।
 *  - removeSudo: root → false (আগে থেকে বিষাক্ত স্টোরে root ঢুকে
 *    থাকলেও — subprocess-এ প্রমাণিত)।
 *  - Control: সাধারণ নম্বর add/remove আগের মতোই কাজ করে।
 *  - STATIC_OWNER_LIDS freeze (source) + settings.ownerLids-এ root LID।
 *  - grant/revoke root-গার্ড regression (main.js — ইতিমধ্যে ছিল, বহাল)।
 *
 * DEFERRED (এই ধাপে নয় — স্পষ্ট নোট সহ টেস্ট):
 *  - ban.js/demote.js root-গার্ড: দুটি ফাইলই queued U3-4 প্যাচে আছে —
 *    ছোঁয়া হয়নি। নিচের টেস্ট দুটি গ্যাপটি *থাকা* যাচাই করে, যাতে
 *    deferral ভুলে না যায়; deferral উঠলে টেস্ট উল্টে যাবে (গার্ড
 *    থাকা যাচাই করবে)।
 *  - commands/owner.js base64 root-কপি: Q20 (আলাদা অনুমোদন ছাড়া ফাইল
 *    মোছা/কপি-মোছা নয়) — মোছা হয়নি; টেস্টটি কপিটি এখনো থাকা নথিভুক্ত করে।
 *
 * lib/index.js-এর DATA_DIR = process.cwd()/data — তাই এই ফাইল লোডের
 * আগেই tmp cwd-তে যাওয়া হয় (repo-তে লেখে না)। Plain node:test +
 * node:assert/strict; CI=true আগেই সেট করা।
 */
process.env.CI = 'true';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s27-'));
fs.mkdirSync(path.join(TMP_DIR, 'data'), { recursive: true });
// lib/index.js লোডের আগেই tmp cwd — DATA_DIR সেখানেই বাঁধা পড়বে।
process.chdir(TMP_DIR);

const store = require(path.join(APP_ROOT, 'lib', 'index'));
const settings = require(path.join(APP_ROOT, 'settings'));

const ROOT_PHONE = '8801869332798';
const ROOT_JID = `${ROOT_PHONE}@s.whatsapp.net`;
const ROOT_LID = '214401160331317@lid';
const SECOND_NUMBER = '8801700000000';
const SECOND_JID = `${SECOND_NUMBER}@s.whatsapp.net`;
const STORE_FILE = path.join(TMP_DIR, 'data', 'userGroupData.json');

test.after(() => {
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

function readStoreFile() {
    return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
}

// ---------- addSudo / removeSudo root-গার্ড ----------

test('S27 addSudo: root-কে কোনো রূপেই sudo-তে ঢোকানো যায় না', async () => {
    for (const form of [ROOT_PHONE, ROOT_JID, ROOT_LID, '01869332798', `+${ROOT_PHONE}`, `${ROOT_PHONE}:12@s.whatsapp.net`]) {
        assert.equal(await store.addSudo(form), false, `addSudo(${form}) → false চাই`);
    }
    store.flushUserGroupData();
    const list = await store.getSudoList();
    assert.equal(list.includes(ROOT_JID), false, 'sudo-তালিকায় root JID নেই');
    assert.equal(list.includes(ROOT_PHONE), false, 'sudo-তালিকায় root ফোন নেই');
    assert.equal(list.includes(ROOT_LID), false, 'sudo-তালিকায় root LID নেই');
    assert.equal(fs.existsSync(STORE_FILE), true, 'স্টোর ফাইল তৈরি হয়েছে (tmp-তে)');
    assert.equal(readStoreFile().sudo.includes(ROOT_JID), false, 'ডিস্কের sudo-তালিকাতেও root নেই');
});

test('S27 removeSudo: root-কে সরানো যায় না (তালিকায় না থাকলেও false)', async () => {
    for (const form of [ROOT_PHONE, ROOT_JID, ROOT_LID]) {
        assert.equal(await store.removeSudo(form), false, `removeSudo(${form}) → false চাই`);
    }
});

test('S27 control: সাধারণ নম্বর add/remove আগের মতোই কাজ করে', async () => {
    assert.equal(await store.addSudo(SECOND_JID), true, 'সাধারণ নম্বর addSudo → true');
    assert.equal((await store.getSudoList()).includes(SECOND_JID), true, 'তালিকায় আছে');
    store.flushUserGroupData();
    assert.equal(readStoreFile().sudo.includes(SECOND_JID), true, 'ডিস্কেও আছে');
    assert.equal(await store.removeSudo(SECOND_JID), true, 'সাধারণ নম্বর removeSudo → true');
    assert.equal((await store.getSudoList()).includes(SECOND_JID), false, 'তালিকা থেকে গেছে');
    store.flushUserGroupData();
    assert.equal(readStoreFile().sudo.includes(SECOND_JID), false, 'ডিস্ক থেকেও গেছে');
});

test('S27 poisoned-store: in-memory স্টোরে root ঢুকে থাকলেও removeSudo তাকে রক্ষা করে', async () => {
    // নোট: ডিস্কের স্টোরে root টিকতেই পারে না — settings.js-এর
    // sanitizeAdminFilesOnce() বুটে userGroupData.json-এর sudo-তালিকা
    // থেকে root (ও ব্লকড) মুছে দেয়। removeSudo-গার্ড in-memory পথ
    // রক্ষা করে: saveUserGroupData() দিয়ে বিষাক্ত অবজেক্ট ঢুকলেও।
    store.saveUserGroupData({ users: {}, groups: {}, sudo: [ROOT_JID, SECOND_JID], warnings: {} });
    const before = await store.getSudoList();
    assert.equal(before.includes(ROOT_JID), true, 'বিষাক্ত in-memory স্টোরে root ঢুকেছে');
    assert.equal(await store.removeSudo(ROOT_JID), false, 'বিষাক্ত স্টোর থেকেও root সরানো যায় না');
    assert.equal((await store.getSudoList()).includes(ROOT_JID), true, 'root তালিকায় বহাল');
    assert.equal(await store.removeSudo(SECOND_JID), true, 'সাধারণ নম্বর সরানো যায়');
    assert.equal((await store.getSudoList()).includes(SECOND_JID), false, 'সাধারণ নম্বর গেছে');
    // Cleanup: root-মুক্ত স্টোরে ফেরত (পরের টেস্টের জন্য)।
    store.saveUserGroupData({ users: {}, groups: {}, sudo: [], warnings: {} });
    assert.equal((await store.getSudoList()).includes(ROOT_JID), false, 'cleanup-এ root গেছে');
});

// ---------- STATIC freeze + grant/revoke regression ----------

test('S27 freeze: STATIC_OWNER_LIDS Object.freeze-এ বাঁধা; ownerLids-এ root LID', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');
    assert.match(src, /const STATIC_OWNER_LIDS = Object\.freeze\(\[\.\.\.new Set\(\[ROOT_SUPER_OWNER_LID/,
        'STATIC_OWNER_LIDS freeze-এ বাঁধা নেই');
    assert.equal(settings.ownerLids.includes(ROOT_LID), true, 'ownerLids-এ root LID আছে');
    assert.equal(settings.ownerLids.includes(ROOT_PHONE), false, 'ownerLids-এ ফোন থাকবে না (LID-তালিকা)');
});

test('S27 regression: main.js grant/revoke-এ root-গার্ড বহাল', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
    assert.match(src, /BASE_SUPER_OWNERS\.has\(norm\)/, 'grant/revoke-এ BASE_SUPER_OWNERS গার্ড নেই');
    assert.match(src, /মূল রুট সুপার-ওনার.*রিমুভ করা যাবে না/, 'revoke-এ root-রক্ষার বার্তা নেই');
});

test('S27 wiring: lib/index.js-এ canonical assertNotRoot গার্ড', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'lib', 'index.js'), 'utf8');
    assert.match(src, /isRootIdentityForSudoGuard/, 'sudo-গার্ড হেল্পার নেই');
    assert.match(src, /assertNotRoot/, 'canonical assertNotRoot ডাকা হয়নি');
    assert.equal((src.match(/isRootIdentityForSudoGuard\(userId\)/g) || []).length >= 2, true,
        'addSudo + removeSudo দুটোতেই গার্ড থাকবে');
});

// ---------- DEFERRED — গ্যাপ নথিভুক্ত (deferral উঠলে টেস্ট উল্টাবে) ----------

test('S27 DEFERRED: ban.js-এ এখনো root-গার্ড নেই (queued U3-4 ফাইল — D1-3-এ ছোঁয়া হয়নি)', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'ban.js'), 'utf8');
    assert.equal(/isRoot|ROOT_SUPER_OWNER|IMMUTABLE_ROOT/.test(src), false,
        'ban.js-এ root-গার্ড চলে এসেছে — deferral উঠেছে, এই টেস্ট উল্টে গার্ড-থাকা যাচাই করো');
});

test('S27 DEFERRED: demote.js-এ এখনো root/bot-গার্ড নেই (queued U3-4 ফাইল — D1-3-এ ছোঁয়া হয়নি)', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'demote.js'), 'utf8');
    assert.equal(/isRoot|ROOT_SUPER_OWNER|IMMUTABLE_ROOT/.test(src), false,
        'demote.js-এ root-গার্ড চলে এসেছে — deferral উঠেছে, এই টেস্ট উল্টে গার্ড-থাকা যাচাই করো');
});

test('S27 DEFERRED: commands/owner.js base64 root-কপি এখনো আছে (Q20 — আলাদা অনুমোদন ছাড়া মোছা হয়নি)', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'owner.js'), 'utf8');
    assert.match(src, /Buffer\.from\('ODgwMTg2OTMzMjc5OA==', 'base64'\)/,
        'owner.js base64-কপি আর নেই — আলাদা অনুমোদনে মোছা হয়েছে, এই টেস্ট আপডেট করো');
});
