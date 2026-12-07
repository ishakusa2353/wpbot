'use strict';
/**
 * Maya v6.0 Unit 5 — §3 remainder:
 *  (1) normal-command timeout 35s -> 60s (main.js NORMAL_JOB_TIMEOUT_MS
 *      + boundary MAX_TIMEOUT_MS clamp — heavy 65s / media 200s / 600s
 *      hard cap untouched);
 *  (2) WATCHDOG_ABORT fallback: a real RSS-watchdog breach mid-download
 *      must reject with code WATCHDOG_ABORT — before this unit every
 *      abort collapsed to DOWNLOAD_TIMEOUT and the `watchdogBreached`
 *      flag was set but never read, so the WATCHDOG_ABORT branches in
 *      apkEngine.js + commands/apk.js were dead for a real breach and
 *      the log hid the cause. The direct-link fallback card must fire
 *      on WATCHDOG_ABORT with no raw error leaking to chat.
 *
 * Mocked RSS (governor stub) + mocked streams/sock — no live network.
 * The watchdog fallback needs a real Railway heavy-download to prove
 * live; VM tests here are mocked.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

let axios;
try {
    axios = require('axios');
} catch {
    console.log('[v6-unit5] skip: axios not installed');
    process.exit(0);
}

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const boundary = require('../lib/mayaErrorBoundary');
const realEngine = require('../lib/media/apkEngine');
const governor = require('../lib/media/resourceGovernor');

/** console.log/error ক্যাপচার করে (test শেষে restore)। */
function captureConsole() {
    const lines = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    console.error = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; console.error = origErr; } };
}

/** PK ম্যাজিক + 1KB — তারপর আর কিছু আসে না (আটকে-থাকা স্ট্রিম)। */
function stalledApkStream() {
    const stream = new Readable({ read() {} });
    stream.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(1024, 0x61)]));
    return stream;
}

test('v6/unit5: NORMAL_JOB_TIMEOUT_MS = 60s (was 35s); heavy 65s untouched', () => {
    assert.match(MAIN_SRC, /const NORMAL_JOB_TIMEOUT_MS = 60 \* 1000;/);
    assert.doesNotMatch(MAIN_SRC, /const NORMAL_JOB_TIMEOUT_MS = 35 \* 1000;/);
    assert.match(MAIN_SRC, /const HEAVY_JOB_TIMEOUT_MS = 65 \* 1000;/);
    assert.equal(boundary.MAX_TIMEOUT_MS, 60 * 1000);
    assert.equal(boundary.clampTimeoutMs(90 * 1000), 60 * 1000);
    assert.equal(boundary.clampTimeoutMs(60 * 1000), 60 * 1000);
    assert.equal(boundary.DEFAULT_TIMEOUT_MS, 30 * 1000);
});

test('v6/unit5: RSS watchdog breach mid-download -> WATCHDOG_ABORT (partial file deleted)', async () => {
    const stream = stalledApkStream();
    const httpGet = async () => ({ data: stream, headers: { 'content-type': 'application/vnd.android.package-archive' } });
    // Mocked RSS: 50ms পরে breach ফায়ার করে (আসল governor-এর 1s পোলের বদলে)।
    const origWatchdog = governor.startRssWatchdog;
    governor.startRssWatchdog = (onBreach) => {
        const t = setTimeout(() => { try { onBreach(999999999, 1000000000); } catch {} }, 50);
        if (t.unref) t.unref();
        return () => clearTimeout(t);
    };
    const mediaDir = governor.resolveMediaDir();
    const before = new Set(fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []);
    const cap = captureConsole();
    let err = null;
    try {
        // ছোট size (5MB) — ডিস্ক-গেট (2.5x + 200MB) যেন /tmp-তে না আটকায়;
        // ওয়াচডগ সব সাইজেই বসে, তাই কোড-পথ একই।
        await realEngine.downloadApk({ url: 'https://cdn.example/big.apk', fileName: 'big.apk', sizeBytes: 5 * 1024 * 1024, httpGet });
    } catch (e) { err = e; } finally {
        cap.restore();
        governor.startRssWatchdog = origWatchdog;
        try { stream.destroy(); } catch {}
    }
    assert.ok(err, 'download must reject');
    assert.equal(err.code, 'WATCHDOG_ABORT', 'breach keeps its own code, not DOWNLOAD_TIMEOUT');
    assert.ok(
        cap.lines.some((l) => l.includes('[apkEngine] download fail code=WATCHDOG_ABORT')),
        'log names the watchdog, not DOWNLOAD_TIMEOUT'
    );
    assert.equal(realEngine._flightSize(), 0, 'single-flight entry cleaned');
    const after = new Set(fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []);
    for (const f of after) assert.ok(before.has(f), `partial file leaked: ${f}`);
});

test('v6/unit5: control — external abort (no watchdog) stays DOWNLOAD_TIMEOUT', async () => {
    const stream = stalledApkStream();
    const httpGet = async () => ({ data: stream, headers: { 'content-type': 'application/vnd.android.package-archive' } });
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 50);
    if (t.unref) t.unref();
    let err = null;
    try {
        await realEngine.downloadApk({ url: 'https://cdn.example/big2.apk', fileName: 'big2.apk', sizeBytes: 5 * 1024 * 1024, httpGet, signal: ac.signal });
    } catch (e) { err = e; } finally {
        try { stream.destroy(); } catch {}
    }
    assert.ok(err, 'download must reject');
    assert.equal(err.code, 'DOWNLOAD_TIMEOUT', 'stall/timeout abort keeps DOWNLOAD_TIMEOUT');
    assert.equal(realEngine._flightSize(), 0, 'single-flight entry cleaned');
});

// --- command level: WATCHDOG_ABORT -> clean direct-link card ----------------

const CHAT = '8801999999999@s.whatsapp.net';
const APK_PATH = require.resolve('../commands/apk');
const ENGINE_PATH = require.resolve('../lib/buttonEngine');
const APK_ENGINE_PATH = require.resolve('../lib/media/apkEngine');

const sent = [];
const animCalls = { finish: [], fail: [], stop: 0 };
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
            sizeBytes: 52428800,
            contentType: 'application/vnd.android.package-archive',
            finalUrl: 'https://cdn.example/wa.apk',
            acceptRanges: false,
        }),
        // v6/unit5: engine rejects exactly as the fixed downloadApkOnce
        // does on a watchdog breach — code WATCHDOG_ABORT.
        downloadApk: async () => {
            const e = new Error('RAM ওয়াচডগ (75%) — ডাউনলোড বাতিল, সরাসরি লিংক দেওয়া হচ্ছে');
            e.code = 'WATCHDOG_ABORT';
            throw e;
        },
        progressBar: (r, t) => `progress ${r}/${t}`,
        fmtSize(n) {
            n = Number(n) || 0;
            if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
            return `${n} B`;
        },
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
function stubAnimator() {
    return {
        message: { key: { id: 'anim-1' } },
        key: { id: 'anim-1' },
        startAuto() {},
        async finish(text) { animCalls.finish.push(text); },
        async fail(text) { animCalls.fail.push(text); },
        stop() { animCalls.stop += 1; },
    };
}
function loadApk() {
    delete require.cache[APK_PATH];
    require.cache[ENGINE_PATH] = { id: ENGINE_PATH, filename: ENGINE_PATH, loaded: true, exports: { createLiveAnimator: async () => stubAnimator() } };
    require.cache[APK_ENGINE_PATH] = { id: APK_ENGINE_PATH, filename: APK_ENGINE_PATH, loaded: true, exports: stubApkEngine() };
    return require('../commands/apk');
}
function resetAll() {
    sent.length = 0;
    animCalls.finish.length = 0;
    animCalls.fail.length = 0;
    animCalls.stop = 0;
}
function makeSock() {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
    };
}
function fakeMsg(text) {
    return { key: { remoteJid: CHAT, fromMe: false, id: 'm1' }, message: { conversation: text } };
}
function aptoideHit(pkg, name = 'App') {
    return { data: { datalist: { list: [{ name, package: pkg, file: { path: 'https://cdn.example/app.apk', vername: '1.0.0', filesize: 123456 }, stats: { downloads: 100 } }] } } };
}
const origAxiosGet = axios.get;
function mockAxiosGet(impl) { axios.get = impl; }
function restoreAxios() { axios.get = origAxiosGet; }

test('v6/unit5: .apk — WATCHDOG_ABORT-এ পরিষ্কার direct-link কার্ড আসে, raw এরর নয়', async () => {
    resetAll();
    const apkCmd = loadApk();
    mockAxiosGet(async () => aptoideHit('com.whatsapp', 'WhatsApp'));
    const cap = captureConsole();
    try {
        await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    } finally { cap.restore(); restoreAxios(); }

    assert.equal(sent.filter((s) => s.content.document).length, 0, 'watchdog-এ document পাঠানো হয় না');
    const card = sent.find((s) => typeof s.content.text === 'string' && s.content.text.includes('cdn.example/app.apk'));
    assert.ok(card, 'fallback কার্ডে সরাসরি ডাউনলোড লিংক আছে');
    for (const s of sent) {
        const t = typeof s.content.text === 'string' ? s.content.text : '';
        assert.ok(!t.includes('WATCHDOG_ABORT'), 'raw কোড চ্যাটে ফাঁস হয় না');
        assert.ok(!t.includes('DOWNLOAD_TIMEOUT'), 'raw কোড চ্যাটে ফাঁস হয় না');
        assert.ok(!t.includes('Error:'), 'stack/raw এরর চ্যাটে ফাঁস হয় না');
    }
    assert.ok(cap.lines.some((l) => l.includes('fallback card sent code=WATCHDOG_ABORT')), 'fallback লগে WATCHDOG_ABORT');
    assert.ok(sent.some((s) => s.content.delete), 'প্রোগ্রেস মেসেজ finally-তে মোছা হয়');
});
