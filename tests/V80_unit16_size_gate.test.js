'use strict';
/**
 * v8.0 U16 A1.5 — Free Fire 18% silent abandonment: size-verification
 * gate + flight settlement tap (lib/media/apkEngine.js).
 *
 * Live 2026-12-03 18:21: `.apk free fire` downloaded 18% (30,932,992 B
 * of 171,370,933 B) then was ABANDONED with NO error line → a
 * curated-link card. The mechanism is unidentified (the live Aptoide
 * CDN cannot be reproduced from this VM — 403 via the egress proxy),
 * so this unit builds the MANDATORY instrumentation + the size gate
 * and says so honestly: a clean-EOF short file (received < preflight
 * size) is now a NAMED failure (SHORT_FILE, with received/expected),
 * it resumes once when Range is available, and the flight promise
 * logs its settlement EVEN IF the handler has moved on.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const TMP_ROOT = fs.mkdtempSync(path.join(__dirname, '..', '.v80-u16-test-tmp-'));
process.env.MEDIA_TMP_DIR = path.join(TMP_ROOT, 'media');
fs.mkdirSync(process.env.MEDIA_TMP_DIR, { recursive: true });
test.after(() => {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

const apkEngine = require('../lib/media/apkEngine');

const FULL = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(19996, 0x41)]);

function captureConsole() {
    const lines = [];
    const origLog = console.log;
    console.log = (...a) => { lines.push(a.map(String).join(' ')); };
    return { lines, restore() { console.log = origLog; } };
}
const tick = () => new Promise((r) => setImmediate(r));

test('V80/U16-A1.5: clean-EOF short file (no Range) → SHORT_FILE with received/expected', async () => {
    // The Free Fire shape: the stream ends cleanly at 18% — no error,
    // no abort. Before the gate this returned as a SUCCESS.
    const cap = captureConsole();
    let err = null;
    try {
        const httpGet = async () => ({ data: Readable.from([FULL.subarray(0, 8000)]), headers: {}, status: 200 });
        await apkEngine.downloadApk({
            url: 'https://example.invalid/short.apk',
            fileName: 'short.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: false,
        });
    } catch (e) { err = e; } finally { cap.restore(); }
    assert.ok(err, 'short file must throw');
    assert.equal(err.code, 'SHORT_FILE', `code ${err && err.code} — SHORT_FILE হওয়া উচিত`);
    assert.equal(err.received, 8000);
    assert.equal(err.expected, FULL.length);
    assert.ok(cap.lines.some((l) => l.includes('flight settled fail') && l.includes('SHORT_FILE')), 'settlement tap লাইন থাকা উচিত: ' + cap.lines.join(' | '));
});

test('V80/U16-A1.5: short file WITH Range → one resume, byte-identical file', async () => {
    const ranges = [];
    let calls = 0;
    const httpGet = async (url, opts) => {
        calls++;
        const range = opts?.headers?.Range || null;
        ranges.push(range);
        if (range) {
            const start = Number(String(range).match(/bytes=(\d+)-/)?.[1]);
            return { data: Readable.from([FULL.subarray(start)]), headers: {}, status: 206 };
        }
        return { data: Readable.from([FULL.subarray(0, 8000)]), headers: {}, status: 200 };
    };
    const cap = captureConsole();
    let res = null;
    try {
        res = await apkEngine.downloadApk({
            url: 'https://example.invalid/short-resume.apk',
            fileName: 'short-resume.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: true,
        });
    } finally { cap.restore(); }
    assert.equal(calls, 2, 'one initial GET + one resume GET');
    assert.deepEqual(ranges, [null, 'bytes=8000-']);
    assert.equal(res.sizeBytes, FULL.length);
    assert.deepEqual(fs.readFileSync(res.diskPath), FULL, 'ফাইল byte-identical হওয়া উচিত');
    await tick();
    assert.ok(cap.lines.some((l) => l.includes('flight settled ok')), 'settlement tap (ok) লাইন থাকা উচিত');
    assert.ok(cap.lines.some((l) => l.includes('short file') && l.includes('resume 1/2')), 'short-file resume লাইন থাকা উচিত');
    res.cleanupFile();
});

test('V80/U16-A1.5: short file that keeps shorting → SHORT_FILE after MAX_RESUMES', async () => {
    let calls = 0;
    const httpGet = async (url, opts) => {
        calls++;
        const range = opts?.headers?.Range || null;
        const start = range ? Number(String(range).match(/bytes=(\d+)-/)?.[1]) : 0;
        // Every stream serves only 4000 more bytes, then clean EOF.
        return { data: Readable.from([FULL.subarray(start, start + 4000)]), headers: {}, status: range ? 206 : 200 };
    };
    let err = null;
    try {
        await apkEngine.downloadApk({
            url: 'https://example.invalid/always-short.apk',
            fileName: 'always-short.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: true,
        });
    } catch (e) { err = e; }
    assert.ok(err);
    assert.equal(err.code, 'SHORT_FILE');
    assert.equal(calls, 3, 'initial + 2 resumes (MAX_RESUMES) = 3 GETs');
    assert.equal(err.received, 12000, '৪০০০×৩ = ১২০০০ বাইট পাওয়া উচিত');
});

test('V80/U16-A1.5: received > total by >10% (stale preflight HEAD) → SIZE_DRIFT, not accepted (v8.0 U16 A5 G6)', async () => {
    const httpGet = async () => ({ data: Readable.from([FULL]), headers: {}, status: 200 });
    // preflight said 10k, the server sent 20k (100% over) — A1.5-এ এটা
    // "stale preflight" বলে মেনে নেওয়া হতো; A5-এ 10%+ drift = থামা
    // (লাইভ 15.6MB-ঘোষণা → 54.4MB-আসল কেসের মতো ভুল ফাইল আটকাতে)।
    const err = await apkEngine.downloadApk({
        url: 'https://example.invalid/bigger.apk',
        fileName: 'bigger.apk',
        sizeBytes: 10000,
        httpGet,
        acceptRanges: false,
    }).catch((e) => e);
    assert.equal(err.code, 'SIZE_DRIFT', '100% বেশি → SIZE_DRIFT');
});

test('V80/U16-A1.5: received > total within 10% (stale preflight HEAD) → accepted (tolerance)', async () => {
    const WITHIN = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(10496, 0x41)]); // 10500 B = +5%
    const httpGet = async () => ({ data: Readable.from([WITHIN]), headers: {}, status: 200 });
    const res = await apkEngine.downloadApk({
        url: 'https://example.invalid/within.apk',
        fileName: 'within.apk',
        sizeBytes: 10000,
        httpGet,
        acceptRanges: false,
    });
    assert.equal(res.sizeBytes, WITHIN.length);
    res.cleanupFile();
});

test('V80/U16-A1.5: full file, no shortfall → no SHORT_FILE, settlement ok', async () => {
    const httpGet = async () => ({ data: Readable.from([FULL]), headers: {}, status: 200 });
    const cap = captureConsole();
    let res = null;
    try {
        res = await apkEngine.downloadApk({
            url: 'https://example.invalid/full.apk',
            fileName: 'full.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: false,
        });
    } finally { cap.restore(); }
    assert.equal(res.sizeBytes, FULL.length);
    await tick();
    assert.ok(cap.lines.some((l) => l.includes('flight settled ok') && l.includes('received=20000')), 'settlement tap-এ received থাকা উচিত');
    res.cleanupFile();
});
