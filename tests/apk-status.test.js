'use strict';
/**
 * SHOTFIX-F — .apk live status + heavySet + 100MB direct-link gate.
 * Media v4.0 (2026-12-01) — 100MB লিমিট বাতিল, 3-টিয়ার অ্যাডাপটিভ
 * ডেলিভারি (Tier 1 <=450MB / Tier 2 <=1.8GB / Tier 3 >1.8GB লিংক-কার্ড);
 * apkEngine-ও buttonEngine-এর মতো require.cache-এ stub করা হয়।
 * Stubbed axios/sock/animator/apkEngine, no network.
 */
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[shotfix-F] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// v8.0 U16 A2.4 — APK cache isolation: this file stubs the download
// (no real file), but the governor's cache is on SHARED disk — an
// entry put by an earlier test file (e.g. M3a's real 50 MB WhatsApp
// download) would be served here and break the tier/status asserts.
// The governor SKIPS tmpfs media dirs, so the isolated dir must live
// on the real disk. HOME can be faked (run 3: HOME=/tmp/fakehome,
// also a tmpfs), so the home dir is only used when it is NOT a tmpfs
// (statfs type check, same magic as the governor's isTmpfs);
// otherwise the repo's parent dir (on the real disk) is used. Set
// BEFORE any apk.js require (each test file is its own process, so
// the governor loads fresh and honours it). Deleted in after().
const TMPFS_MAGIC = 0x1021994;
function isTmpfsDir(dir) {
    try {
        if (typeof fs.statfsSync !== 'function') return false;
        const st = fs.statfsSync(dir);
        return st && typeof st.type === 'number' && st.type === TMPFS_MAGIC;
    } catch { return false; }
}
function makeIsolatedTmp() {
    for (const base of [os.homedir(), path.join(__dirname, '..', '..'), os.tmpdir()]) {
        try {
            if (isTmpfsDir(base)) continue;
            return fs.mkdtempSync(path.join(base, '.maya-apkstatus-'));
        } catch {}
    }
    return fs.mkdtempSync(path.join(os.tmpdir(), 'maya-apkstatus-'));
}
const ISOLATED_TMP = makeIsolatedTmp();
process.env.MEDIA_TMP_DIR = ISOLATED_TMP;
test.after(() => {
    try { fs.rmSync(ISOLATED_TMP, { recursive: true, force: true }); } catch {}
});

const CHAT = '8801999999999@s.whatsapp.net';
const APK_PATH = require.resolve('../commands/apk');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');

// Media v4.0 — stub apkEngine-এর আচরণ (preflight সাইজ + ডাউনলোড)।
const engineState = { preflightSize: 52428800, downloadBehavior: 'ok' };
function stubApkEngine() {
    const MB = 1024 * 1024;
    return {
        TIER1_MAX_BYTES: 100000000,
        TIER2_MAX_BYTES: 1800000000,
        tierFor(n) {
            const s = Number(n) || 0;
            if (s <= 0) return 'unknown';
            if (s <= 100000000) return 'auto';
            if (s <= 500000000) return 'confirm';
            if (s <= 1800000000) return 'confirm-strong';
            return 'link-only';
        },
        preflightHead: async () => ({
            sizeBytes: engineState.preflightSize,
            contentType: 'application/vnd.android.package-archive',
            finalUrl: 'https://cdn.example/wa.apk',
        }),
        downloadApk: async () => {
            if (engineState.downloadBehavior === 'magic') {
                const e = new Error('not apk');
                e.code = 'MAGIC_BYTE';
                throw e;
            }
            if (engineState.downloadBehavior === 'watchdog') {
                const e = new Error('watchdog');
                e.code = 'WATCHDOG_ABORT';
                throw e;
            }
            if (engineState.downloadBehavior === 'overflow') {
                const e = new Error('1.8GB overflow');
                e.code = 'TIER3_OVERFLOW';
                throw e;
            }
            return {
                diskPath: '/tmp/fake-wa.apk',
                sizeBytes: engineState.preflightSize || 52428800,
                tier: 1,
                contentType: 'application/vnd.android.package-archive',
                cleanupFile: () => {},
            };
        },
        progressBar: (r, t) => `progress ${r}/${t}`,
        fmtSize(n) {
            n = Number(n) || 0;
            if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
            return `${n} B`;
        },
        // v5.0 — ক্যাপশন/কার্ডে দশমিক সাইজ (আসল ইঞ্জিনের fmtSizeDecimal-এর মতো)।
        fmtSizeDecimal(n) {
            n = Number(n) || 0;
            if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
            if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
            if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
            return `${n} B`;
        },
        detectObb: () => null,
    };
}

const sent = [];
const order = [];
const animCalls = { created: [], startAuto: [], finish: [], fail: [], stop: 0 };
function stubAnimator() {
    return {
        message: { key: { id: 'anim-1' } },
        key: { id: 'anim-1' },
        startAuto(stages) { animCalls.startAuto.push(stages); },
        async finish(text) { animCalls.finish.push(text); },
        async fail(text) { animCalls.fail.push(text); },
        stop() { animCalls.stop += 1; }
    };
}
function loadApkWithEngine(engineStub) {
    delete require.cache[APK_PATH];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: engineStub };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngine() };
    return require('../commands/apk');
}
function resetAll() {
    sent.length = 0;
    order.length = 0;
    animCalls.created.length = 0;
    animCalls.startAuto.length = 0;
    animCalls.finish.length = 0;
    animCalls.fail.length = 0;
    animCalls.stop = 0;
    engineState.preflightSize = 52428800;
    engineState.downloadBehavior = 'ok';
}
function makeSock() {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        }
    };
}
function fakeMsg(text) {
    return {
        key: { remoteJid: CHAT, fromMe: false, id: 'm1' },
        message: { conversation: text }
    };
}
function aptoideReply({ name = 'WhatsApp', pkg = 'com.whatsapp', filesize = 52428800, url = 'https://cdn.example/wa.apk' } = {}) {
    return { data: { datalist: { list: [{ name, package: pkg, file: { path: url, vername: '2.25.1', filesize }, stats: { downloads: 1000000 } }] } } };
}
const origAxiosGet = axios.get;
function mockAxiosGet(impl) { axios.get = impl; }
function restoreAxios() { axios.get = origAxiosGet; }

test('apk: ছোট ফাইল — ট্র্যাকার স্ট্যাটাস (খোঁজা হচ্ছে) axios-এর আগে → ডাউনলোড-ধাপ → document', async () => {
    resetAll();
    const engineStub = {
        createLiveAnimator: async (_sock, _chatId, opts) => {
            animCalls.created.push(opts);
            order.push('animator-created');
            return stubAnimator();
        }
    };
    const apkCmd = loadApkWithEngine(engineStub);
    mockAxiosGet(async () => { order.push('axios'); return aptoideReply(); });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    // v7.5 U4 (§3) — animator বাদ: ট্র্যাকারই একমাত্র স্ট্যাটাস পথ।
    assert.equal(animCalls.created.length, 0, 'animator আর তৈরি হয় না');
    assert.equal(animCalls.startAuto.length, 0, 'startAuto আর নেই');
    // v6.0 Unit 6 (§6) — ডাউনলোড-পথে anim.finish() আর ডাকা হয় না
    // (finish() 700ms পরে মেসেজ মুছে ফেলত — ট্র্যাকারের মেসেজটাই যেত);
    // v7.5 U4 — ট্র্যাকার নিজের মেসেজ মোছে (finally-তে finish())।
    assert.equal(animCalls.finish.length, 0, 'ডাউনলোড-পথে finish নয় — ট্র্যাকার handover');
    assert.equal(animCalls.fail.length, 0, 'সফলতায় fail নয়');
    assert.equal(animCalls.stop, 0, 'animator কখনো থামানো হয় না');
    assert.ok(order.includes('axios'), 'axios ডাকা হয়');
    // স্ট্যাটাস মেসেজ সবার আগে (axios-এর আগে): sent[0] = search-ধাপ।
    const status0 = sent[0];
    assert.ok(status0 && typeof status0.content.text === 'string', 'ট্র্যাকার স্ট্যাটাস পাঠানো হয়');
    assert.match(status0.content.text, /📥 whatsapp/);
    assert.match(status0.content.text, /ধাপ: 🔎 খোঁজা হচ্ছে \(1\/6\)/);
    assert.ok(
        sent.some((s) => typeof s.content.text === 'string' && /ধাপ: ⬇ ডাউনলোড চলছে/.test(s.content.text)),
        'ট্র্যাকার স্ট্যাটাস-টেক্সট পাঠায়/এডিট করে'
    );
    const doc = sent.find((s) => s.content.document);
    assert.ok(doc, 'document পাঠানো হয়েছে');
    assert.equal(doc.content.mimetype, 'application/vnd.android.package-archive');
    assert.equal(doc.content.fileName, 'WhatsApp.apk');
    assert.equal(doc.content.document.url, '/tmp/fake-wa.apk', 'document এখন ডাউনলোড করা ডিস্ক-ফাইল (রিমোট URL নয়)');
    assert.match(doc.content.caption, /52\.4 MB/); // v5.0 দশমিক: 52,428,800 B = 52.4 MB (MiB-এ 50.0 MB হতো)
});

test('apk: 2.5GB ফাইল — Tier 3, কখনো document নয়, direct-link কার্ড আসে', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    const big = 2684354560; // 2.5GB — Tier 3 (>1.8GB)
    engineState.preflightSize = big; // প্রি-ফ্লাইট HEAD-এর আসল সাইজ
    mockAxiosGet(async () => aptoideReply({ name: 'PUBG_MOBILE', pkg: 'com.tencent.ig', filesize: big, url: 'https://cdn.example/pubg.apk' }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk PUBG Mobile'), 'PUBG Mobile');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, '2.5GB কখনো document নয়');
    const card = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('https://cdn.example/pubg.apk'));
    assert.ok(card, 'direct-link কার্ডে Aptoide URL আছে');
    assert.match(card.content.text, /1\.8GB-এর বেশি/);
    // v7.5 U4 (§3) — animator বাদ: Tier-3 কার্ডেও ট্র্যাকার finish()
    // (delete) দিয়ে স্ট্যাটাস মোছে।
    assert.ok(findStatusDelete(), 'বড় ফাইলেও প্রোগ্রেস মেসেজ মোছা হয়');
});

test('apk: axios ব্যর্থ হলে ট্র্যাকার fail করে, document আসে না', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    mockAxiosGet(async () => { order.push('axios'); throw new Error('network down'); });
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    // v7.5 U4 (§3) — animator বাদ: এরর ট্র্যাকারের স্ট্যাটাসেই
    // edit-in-place (fail()) হয় — আলাদা animator-fail নয়।
    assert.equal(animCalls.fail.length, 0, 'animator fail আর নেই');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /APK আনতে পারিনি/.test(s.content.text)), 'ট্র্যাকার fail-টেক্সট পাঠায়');
    assert.equal(sent.filter((s) => s.content.document).length, 0);
});

test('apk: অ্যাপ না পাওয়া গেলে fail, document নয়', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    mockAxiosGet(async () => ({ data: { datalist: { list: [] } } }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk nosuchapp'), 'nosuchapp');
    } finally { restoreAxios(); }

    // v7.5 U4 (§3) — animator বাদ: not-found ট্র্যাকারের স্ট্যাটাসেই
    // fail() হয় (edit-in-place)।
    assert.equal(animCalls.fail.length, 0, 'animator fail আর নেই');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /পাওয়া যায়নি/.test(s.content.text)), 'not-found fail-টেক্সট পাঠায়');
    assert.equal(sent.filter((s) => s.content.document).length, 0);
});

test('apk: ট্র্যাকার স্ট্যাটাস সবসময় পাঠানো হয়, তবু document আসে', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({}); // createLiveAnimator নেই
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    // v7.5 U4 (§3) — animator না থাকলেও ট্র্যাকার নিজের স্ট্যাটাস
    // পাঠায় (statusMsg/plain-text ফলব্যাক আর নেই)।
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /🔎 খোঁজা হচ্ছে/.test(s.content.text)), 'ট্র্যাকার স্ট্যাটাস পাঠানো হয়');
    const doc = sent.find((s) => s.content.document);
    assert.ok(doc, 'ফলব্যাকেও document আসে');
    assert.equal(doc.content.fileName, 'WhatsApp.apk');
});

test('apk: টিয়ার সীমা এক্সপোর্ট (v8.0 U16 A5, decimal SI) — 100MB-তে document, 100MB+1-এ হ্যাঁ/না কার্ড, 1.8GB-তে হ্যাঁ/না কার্ড, 1.8GB+1B-তে direct-link', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    assert.equal(apkCmd.TIER1_MAX_BYTES, 100000000, 'Tier সীমা 100MB (auto)');
    assert.equal(apkCmd.TIER2_MAX_BYTES, 1800000000, 'Tier সীমা 1.8GB (link-only)');
    assert.equal(apkCmd.MAX_APK_DIRECT_BYTES, undefined, 'পুরনো 100MB লিমিট বাতিল');

    // ঠিক 100MB (auto) → document
    engineState.preflightSize = 100000000;
    mockAxiosGet(async () => aptoideReply({ filesize: 100000000 }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 1, 'ঠিক 100MB-তে document');

    // 100MB+1 (confirm) → হ্যাঁ/না কার্ড, document নয়
    resetAll();
    engineState.preflightSize = 100000001;
    mockAxiosGet(async () => aptoideReply({ filesize: 100000001 }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0, '100MB+1-এ document নয় (confirm)');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /একশো এমবির বেশি/.test(s.content.text)), 'confirm কার্ডে Prime-এর কথা আছে');

    // ঠিক 1.8GB (confirm-strong) → হ্যাঁ/না কার্ড, document নয়
    resetAll();
    engineState.preflightSize = 1800000000;
    mockAxiosGet(async () => aptoideReply({ filesize: 1800000000 }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0, '1.8GB-তে document নয় (confirm-strong)');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /পাঁচশো এমবির বেশি/.test(s.content.text)), 'strong কার্ডে পাঁচশো এমবির বেশি আছে');

    // 1.8GB+1B (link-only) → document নয়, লিংক-কার্ড
    resetAll();
    engineState.preflightSize = 1800000001;
    mockAxiosGet(async () => aptoideReply({ filesize: 1800000001 }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0, '1.8GB+1B-তে document নয় (link-only)');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /1\.8GB-এর বেশি/.test(s.content.text)), 'link-only কার্ডে 1.8GB-এর বেশি লেখা আছে');
});

test('apk: A2.4 version probe — cache hit + preflight Tier 3 → cached file NOT served, link card', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    // Pre-populate the cache with a real 50 MB WhatsApp APK (v2.25.1).
    const governor = require('../lib/media/resourceGovernor');
    const realFile = path.join(ISOLATED_TMP, 'wa-real.apk');
    fs.writeFileSync(realFile, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(1000, 0x41)]));
    const put = await governor.apkCachePut('apk:com.whatsapp@2.25.1', realFile, { query: 'whatsapp', packageName: 'com.whatsapp', version: '2.25.1' });
    assert.ok(put, 'cache pre-populated');
    // The store now says the file is Tier 3 (1.8GB+1B) — the cached
    // copy is stale and must NOT be served as a document.
    engineState.preflightSize = 1800 * 1024 * 1024 + 1;
    mockAxiosGet(async () => aptoideReply({ filesize: 1800 * 1024 * 1024 + 1 }));
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }
    assert.equal(sent.filter((s) => s.content.document).length, 0, 'Tier 3 probe → no document, even with a cache hit');
    assert.ok(sent.some((s) => typeof s.content.text === 'string' && /1\.8GB-এর বেশি/.test(s.content.text)), 'Tier 3 link card sent');
});

test('apk: ম্যাজিক-বাইট ব্যর্থ হলে HTML পেজ APK হিসেবে পাঠানো হয় না', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    engineState.downloadBehavior = 'magic';
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'MAGIC_BYTE-এ document নয়');
    // v6.0 Unit 6 (§6) — MAGIC_BYTE-এ tracker.fail() স্ট্যাটাস মেসেজেই
    // সৎ বার্তা লেখে (edit-in-place, finally আর মোছে না)।
    assert.ok(
        sent.some((s) => typeof s.content.text === 'string' && /APK নয়|ভুল ফাইল/.test(s.content.text)),
        'MAGIC_BYTE-এ সৎ বার্তা পাঠানো হয়'
    );
});

test('apk: ওয়াচডগ ট্রিগারে Tier-2 ফলব্যাক — প্রিমিয়াম লিংক-কার্ড আসে, document নয়', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    engineState.downloadBehavior = 'watchdog';
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'ওয়াচডগে document নয়');
    const card = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('https://cdn.example/wa.apk'));
    assert.ok(card, 'ফলব্যাক লিংক-কার্ডে Aptoide URL আছে');
});

// ---------------------------------------------------------------------------
// v5.0 §3 — প্রোগ্রেস মেসেজ মুছে ফেলা + TIER3_OVERFLOW লিংক-কার্ড।
// ---------------------------------------------------------------------------

/** v5.0: প্রোগ্রেস স্ট্যাটাস মেসেজের delete-এন্ট্রি খোঁজা (Baileys delete shape).
 * v7.5 U4 (§3) — ট্র্যাকার এখন নিজের স্ট্যাটাস মেসেজ পাঠায় (animator-
 * হ্যান্ডওভার বাদ, 'anim-1' আর নেই); finish() সেই মেসেজটাই delete
 * করে। এই ফাইলের ফ্লোতে একমাত্র delete-ই ট্র্যাকারের finish() — তাই
 * যেকোনো delete-এন্ট্রিই প্রোগ্রেস-মেসেজের মুছে-ফেলা প্রমাণ করে। */
function findStatusDelete() {
    return sent.find((s) => s.content.delete) || null;
}

test('apk v5.0: সফল ডাউনলোডে document পাঠানোর পর প্রোগ্রেস মেসেজ মোছা হয়', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    assert.ok(sent.find((s) => s.content.document), 'document পাঠানো হয়েছে');
    const del = findStatusDelete();
    assert.ok(del, 'প্রোগ্রেস মেসেজের delete পাঠানো হয়েছে (সফল পথে)');
    assert.ok(sent.indexOf(del) > sent.findIndex((s) => s.content.document), 'delete document পাঠানোর পরে আসে');
});

test('apk v5.0: Tier-2 ফলব্যাকে (ওয়াচডগ) প্রোগ্রেস মেসেজ মোছা হয়, "0%" আটকে থাকে না', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    engineState.downloadBehavior = 'watchdog';
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    assert.ok(sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('https://cdn.example/wa.apk')), 'ফলব্যাক কার্ড আসে');
    assert.ok(findStatusDelete(), 'Tier-2 ফলব্যাকে প্রোগ্রেস মেসেজ মোছা হয়েছে');
});

test('apk v5.0: TIER3_OVERFLOW-এ লিংক-কার্ড আসে (generic "আনতে পারিনি" নয়) + প্রোগ্রেস মোছা হয়', async () => {
    resetAll();
    const apkCmd = loadApkWithEngine({ createLiveAnimator: async () => stubAnimator() });
    engineState.downloadBehavior = 'overflow';
    mockAxiosGet(async () => aptoideReply());
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'overflow-এ document নয়');
    const card = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('https://cdn.example/wa.apk'));
    assert.ok(card, 'TIER3_OVERFLOW-এ লিংক-কার্ডে Aptoide URL আছে');
    assert.match(card.content.text, /1\.8GB-এর বেশি/, 'overflow কার্ডে 1.8GB-এর বেশি লেখা আছে');
    assert.ok(!sent.some((s) => typeof s.content.text === 'string' && /APK আনতে পারিনি/.test(s.content.text)), 'overflow-এ generic ব্যর্থতা নয়');
    assert.ok(findStatusDelete(), 'TIER3_OVERFLOW পথে প্রোগ্রেস মেসেজ মোছা হয়েছে');
});
