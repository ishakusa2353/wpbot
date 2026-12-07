// ─────────────────────────────────────────────────────────────────────────────
// Stage 3 Phase A — A6: mayaSettingsCache + groupSettings tests
// (plan §3.4 contract N-7, §5 K-3 scope split, §3.2 M-4 A6 part, §6 A6 row,
//  approved Q3 defaults).
//
// Verifies:
//   T1  TTL expiry — মেয়াদ শেষ হলে loader আবার চলে (options ttlMs দিয়ে)।
//   T2  in-flight dedupe — একই কী-তে ৩টি concurrent get = ১টি loader কল,
//       তিনজনেই একই promise/value পায়।
//   T3  timeout-race 'ui' — loader দেরি করলে tenant default ফেরত; দেরিতে
//       আসা loader-মান ক্যাশে জমে না (পরের read আবার loader চালায়)।
//   T4  timeout-race 'security' — timeout হলে THROW (fail-closed, কোনো
//       ডিফল্ট নয়); কিছুই ক্যাশে জমে না।
//   T5  loader throw — এরর propagate হয়, ক্যাশে জমে না, পরের read আবার চেষ্টা করে।
//   T6  invalidate — পুরো tenant + scope-ভিত্তিক; পরের read নতুন মান দেয়।
//   T7  get() validation — খালি tenantId / ভুল scope / খালি key / non-function
//       loader -> throw।
//   T8  groupSettings defaults — নতুন গ্রুপে Q3 ডিফল্ট হুবহু
//       {antilink:'off', antitag:'off', welcome:false, goodbye:false,
//        antiforeign:'off', warnLimit:3}।
//   T9  setGroupSettings — merge + save; অচেনা কী / ভুল মান / খালি groupJid -> throw।
//   T10 invalidate-on-save wiring — get -> set -> get নতুন মান দেয় (settings
//       cache-এ এন্ট্রি জমা হয়, saveState invalidate করে)।
//   T11 restart persistence — দুই in-memory ক্যাশ খালি করলেও ডিস্কের
//       state.json থেকে একই settings ফেরত (namespace অক্ষত)।
//   T12 settings.maya.cache ব্লক — settingsTtlMs 5min, timeoutRaceMs 300ms।
//
// Plain node:test + node:assert/strict. tmpDir isolation — cwd শুরুতেই TMP-তে
// নিয়ে তারপর মডিউল require করা হয় (tenantManager-এর TENANTS_ROOT_DIR
// লোড-সময়ে cwd থেকে বাঁধা হয় — A3 প্যাটার্ন), আর after()-এ S6 প্যাটার্নে
// cwd আগে WORK-এ ফিরিয়ে তারপর TMP মোছা হয় (নইলে রানার hang)।
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { after, beforeEach } = require('node:test');

const WORK = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-a6-'));

// cwd TMP-তে নিয়ে তারপর require — সব tenant-পাথ TMP/data/tenants/-এ যায়।
process.chdir(TMP);

const cache = require('../lib/mayaSettingsCache');
const store = require('../lib/tenantStateStore');
const settings = require('../settings');

after(() => {
    // S6 pattern: cwd আগে WORK-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে ফেললে
    // node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

beforeEach(() => {
    cache.resetForTests();
    store._clearCacheForTests();
});

function sockFor(phone) {
    return { user: { id: `${phone}:1@s.whatsapp.net` } };
}

const PHONE = '8801700000001';
// প্রতিটি state-ছোঁয়া টেস্টের নিজের phone — একই TMP/data ভাগ হলেও tenant আলাদা।
const PHONE_T9 = '8801700000002';
const PHONE_T10 = '8801700000003';
const PHONE_T11 = '8801700000004';
const GROUP = '120363000000000001@g.us';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------- T1: TTL expiry ----------------
test('T1: TTL expiry — মেয়াদ শেষ হলে loader আবার চলে', async () => {
    let calls = 0;
    const loader = () => { calls++; return `v${calls}`; };
    assert.equal(await cache.get('t1', 'ui', 'k', loader, { ttlMs: 25 }), 'v1');
    assert.equal(await cache.get('t1', 'ui', 'k', loader, { ttlMs: 25 }), 'v1', 'TTL-এর ভেতরে cached');
    assert.equal(calls, 1, 'TTL-এর ভেতরে loader আর চলেনি');
    await sleep(60);
    assert.equal(await cache.get('t1', 'ui', 'k', loader, { ttlMs: 25 }), 'v2', 'TTL শেষে নতুন মান');
    assert.equal(calls, 2, 'TTL শেষে loader আবার চলেছে');
});

// ---------------- T2: in-flight dedupe ----------------
test('T2: in-flight dedupe — ৩টি concurrent get = ১টি loader কল, একই promise', async () => {
    let calls = 0;
    const loader = async () => { calls++; await sleep(30); return 'shared'; };
    const p1 = cache.get('t2', 'ui', 'k', loader);
    const p2 = cache.get('t2', 'ui', 'k', loader);
    const p3 = cache.get('t2', 'ui', 'k', loader);
    assert.equal(p1, p2, 'concurrent get একই promise ফেরত দেয়');
    assert.equal(p2, p3);
    const values = await Promise.all([p1, p2, p3]);
    assert.deepEqual(values, ['shared', 'shared', 'shared']);
    assert.equal(calls, 1, 'loader মাত্র একবার চলেছে');
    assert.equal(await cache.get('t2', 'ui', 'k', loader), 'shared', 'তারপর cached মান');
    assert.equal(calls, 1, 'cached read-এ loader আর চলেনি');
});

// ---------------- T3: timeout-race 'ui' ----------------
test("T3: timeout-race 'ui' — দেরি হলে tenant default; দেরির মান ক্যাশে জমে না", async () => {
    let slowCalls = 0;
    const slowLoader = async () => { slowCalls++; await sleep(80); return 'slow-value'; };
    const got = await cache.get('t3', 'ui', 'k', slowLoader, { timeoutMs: 20, defaultValue: 'DEF' });
    assert.equal(got, 'DEF', 'timeout-এ ui scope tenant default ফেরত দেয়');
    await sleep(100); // slow loader-এর দেরি-মান আসার সময় দেওয়া
    assert.equal(slowCalls, 1);
    // দেরি-মান ক্যাশে জমেনি — পরের read আবার loader চালায়।
    const fresh = await cache.get('t3', 'ui', 'k', () => 'fresh', { timeoutMs: 20 });
    assert.equal(fresh, 'fresh');
});

// ---------------- T4: timeout-race 'security' ----------------
test("T4: timeout-race 'security' — timeout হলে THROW (fail-closed); কিছুই ক্যাশে জমে না", async () => {
    const slowLoader = async () => { await sleep(80); return 'slow-value'; };
    await assert.rejects(
        cache.get('t4', 'security', 'k', slowLoader, { timeoutMs: 20 }),
        /fail-closed/,
        'security scope-এ timeout = throw, ডিফল্ট নয়'
    );
    await sleep(100);
    const fresh = await cache.get('t4', 'security', 'k', () => 'fresh', { timeoutMs: 20 });
    assert.equal(fresh, 'fresh', 'timeout-এর মান ক্যাশে জমেনি');
});

// ---------------- T5: loader throw ----------------
test('T5: loader throw — এরর propagate হয়, ক্যাশে জমে না, পরের read আবার চেষ্টা করে', async () => {
    let calls = 0;
    const failing = () => { calls++; throw new Error('disk boom'); };
    await assert.rejects(cache.get('t5', 'ui', 'k', failing), /disk boom/);
    assert.equal(calls, 1);
    const ok = await cache.get('t5', 'ui', 'k', () => 'recovered');
    assert.equal(ok, 'recovered', 'এররের পর আবার loader চলে');
    assert.equal(calls, 1, 'দ্বিতীয় loader আলাদা ফাংশন — failing আর চলেনি');
    assert.equal(cache._cachedCountForTests(), 1, 'শুধু সফল মান ক্যাশে আছে');
});

// ---------------- T6: invalidate ----------------
test('T6: invalidate — পুরো tenant ও scope-ভিত্তিক; পরের read নতুন মান দেয়', async () => {
    let uiCalls = 0;
    let secCalls = 0;
    const uiLoader = () => { uiCalls++; return `ui${uiCalls}`; };
    const secLoader = () => { secCalls++; return `sec${secCalls}`; };
    assert.equal(await cache.get('t6', 'ui', 'k', uiLoader), 'ui1');
    assert.equal(await cache.get('t6', 'security', 'k', secLoader), 'sec1');
    cache.invalidate('t6', 'ui');
    assert.equal(await cache.get('t6', 'ui', 'k', uiLoader), 'ui2', 'ui invalidate-এর পর নতুন মান');
    assert.equal(await cache.get('t6', 'security', 'k', secLoader), 'sec1', 'security এন্ট্রি অক্ষত');
    cache.invalidate('t6');
    assert.equal(await cache.get('t6', 'security', 'k', secLoader), 'sec2', 'পুরো tenant invalidate-এর পর নতুন মান');
    assert.equal(cache.invalidate(''), false, 'খালি tenantId invalidate = false (never throws)');
    assert.equal(cache.invalidate('no-such-tenant'), true, 'অচেনা tenant invalidate-ও safe');
});

// ---------------- T7: get() validation ----------------
test('T7: get() validation — খালি tenantId / ভুল scope / খালি key / non-function loader -> throw', async () => {
    await assert.rejects(cache.get('', 'ui', 'k', () => 1), /tenantId is required/);
    await assert.rejects(cache.get('t7', 'admin', 'k', () => 1), /invalid scope/);
    await assert.rejects(cache.get('t7', 'ui', '', () => 1), /key is required/);
    await assert.rejects(cache.get('t7', 'ui', 'k', 'not-a-function'), /loaderFn must be a function/);
    assert.equal(cache._cachedCountForTests(), 0, 'ভুল কলে কিছু ক্যাশে জমেনি');
});

// ---------------- T8: groupSettings defaults ----------------
test('T8: groupSettings defaults — নতুন গ্রুপে Q3 ডিফল্ট হুবহু', async () => {
    const sock = sockFor(PHONE);
    const got = await store.getGroupSettings(sock, GROUP);
    assert.deepEqual(got, {
        antilink: 'off',
        antitag: 'off',
        welcome: false,
        goodbye: false,
        antiforeign: 'off',
        warnLimit: 3
    }, 'Q3 defaults');
    assert.deepEqual(store.GROUP_SETTINGS_DEFAULTS, {
        antilink: 'off', antitag: 'off', welcome: false,
        goodbye: false, antiforeign: 'off', warnLimit: 3
    });
    assert.ok(Object.isFrozen(store.GROUP_SETTINGS_DEFAULTS), 'defaults frozen — কেউ বদলাতে পারবে না');
});

// ---------------- T9: setGroupSettings ----------------
test('T9: setGroupSettings — merge + save; অচেনা কী / ভুল মান / খালি groupJid -> throw', async () => {
    const sock = sockFor(PHONE_T9);
    const afterSet = store.setGroupSettings(sock, GROUP, { antilink: 'on', warnLimit: 5 });
    assert.equal(afterSet.antilink, 'on');
    assert.equal(afterSet.warnLimit, 5);
    assert.equal(afterSet.antitag, 'off', 'না-দেওয়া কী ডিফল্টই থাকে');
    const got = await store.getGroupSettings(sock, GROUP);
    assert.equal(got.antilink, 'on');
    assert.equal(got.warnLimit, 5);
    assert.equal(got.welcome, false);
    assert.throws(() => store.setGroupSettings(sock, GROUP, { unknownKey: true }), /unknown group setting/);
    assert.throws(() => store.setGroupSettings(sock, GROUP, { antilink: 'yes' }), /must be 'off' \| 'on'/);
    assert.throws(() => store.setGroupSettings(sock, GROUP, { welcome: 'yes' }), /must be a boolean/);
    assert.throws(() => store.setGroupSettings(sock, GROUP, { warnLimit: 0 }), /must be an integer >= 1/);
    assert.throws(() => store.setGroupSettings(sock, GROUP, { warnLimit: 1.5 }), /must be an integer >= 1/);
    assert.throws(() => store.setGroupSettings(sock, '', { antilink: 'on' }), /groupJid is required/);
    assert.throws(() => store.setGroupSettings(sock, GROUP, null), /must be an object/);
    const unchanged = await store.getGroupSettings(sock, GROUP);
    assert.equal(unchanged.antilink, 'on', 'ভুল patch-এ আগের মান বদলায়নি');
    assert.equal(unchanged.warnLimit, 5);
});

// ---------------- T10: invalidate-on-save wiring ----------------
test('T10: invalidate-on-save — get -> set -> get নতুন মান দেয় (saveState cache invalidate করে)', async () => {
    const sock = sockFor(PHONE_T10);
    const first = await store.getGroupSettings(sock, GROUP);
    assert.equal(first.antilink, 'off');
    assert.ok(cache._cachedCountForTests() >= 1, 'getGroupSettings settings cache-এ এন্ট্রি জমায়');
    store.setGroupSettings(sock, GROUP, { antilink: 'on' });
    const second = await store.getGroupSettings(sock, GROUP);
    assert.equal(second.antilink, 'on', 'save-এর পর read নতুন মান দেয় — stale cache নয়');
});

// ---------------- T11: restart persistence ----------------
test('T11: restart persistence — ক্যাশ খালি করলেও ডিস্কের state.json থেকে একই settings', async () => {
    const sock = sockFor(PHONE_T11);
    store.setGroupSettings(sock, GROUP, { antilink: 'on', welcome: true, warnLimit: 2 });
    // Restart-এর অনুকরণ: দুই in-memory ক্যাশই খালি (মডিউল re-require নয়)।
    store._clearCacheForTests();
    cache.resetForTests();
    const got = await store.getGroupSettings(sock, GROUP);
    assert.equal(got.antilink, 'on');
    assert.equal(got.welcome, true);
    assert.equal(got.warnLimit, 2);
    assert.equal(got.antitag, 'off', 'ডিফল্ট merge restart-এর পরও ঠিক');
    // ডিস্কে namespace অক্ষত — শুধু overrides জমা হয়, ডিফল্ট ডিস্কে লেখা হয় না।
    const statePath = path.join(TMP, 'data', 'tenants', PHONE_T11, 'state.json');
    const onDisk = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.ok(onDisk.groupSettings, 'state.json-এ groupSettings namespace আছে');
    assert.deepEqual(onDisk.groupSettings[GROUP], { antilink: 'on', welcome: true, warnLimit: 2 });
});

// ---------------- T12: settings.maya.cache block ----------------
test('T12: settings.maya.cache — settingsTtlMs 5min, timeoutRaceMs 300ms', () => {
    assert.equal(settings.maya.cache.settingsTtlMs, 5 * 60 * 1000);
    assert.equal(settings.maya.cache.timeoutRaceMs, 300);
    assert.equal(cache.DEFAULT_TTL_MS, 5 * 60 * 1000);
    assert.equal(cache.DEFAULT_TIMEOUT_MS, 300);
});
