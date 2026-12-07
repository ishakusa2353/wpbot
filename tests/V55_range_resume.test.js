'use strict';
/**
 * v5.5-A §3 — Range-resume (apkEngine.downloadApk) + per-package
 * single-flight.
 *
 * A mock httpGet serves a 20000-byte APK (PK magic). The first stream
 * emits the first 8000 bytes then dies with ECONNRESET. With
 * acceptRanges:true the engine must resume with `Range: bytes=8000-`,
 * get 206 + the rest, and finish with a byte-identical file. Without
 * Accept-Ranges it must NOT retry and must delete the partial. The
 * resume cap is 2 (3 GETs total). Two concurrent downloads of the SAME
 * package share ONE download (one httpGet call, same diskPath,
 * refcounted cleanup).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Readable } = require('node:stream');

const apkEngine = require('../lib/media/apkEngine');
const governor = require('../lib/media/resourceGovernor');

const FULL = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(19996, 0x41)]);
const CUT_AT = 8000;

function mediaDirFiles() {
    const dir = governor.resolveMediaDir();
    return { dir, files: new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []) };
}

function leftovers(before) {
    const { dir, files } = mediaDirFiles();
    void dir;
    return [...files].filter((f) => !before.files.has(f));
}

/** First stream: prefix then ECONNRESET — but ONLY after the prefix
 * has been handed to the consumer. The old version destroyed on a
 * fixed 50 ms timer, which raced the pipeline: under suite load the
 * destroy could fire before the gate Transform had processed the
 * chunk (received === 0), so the engine correctly refused to resume
 * and the test failed flakily (run 2). Destroying from the second
 * read() — i.e. after the prefix was consumed — makes the drop
 * deterministic: `received` is always the prefix length. */
function failingStream(prefix) {
    let pushed = false;
    const s = new Readable({
        read() {
            if (!pushed) {
                pushed = true;
                this.push(prefix);
            } else {
                setTimeout(() => s.destroy(new Error('ECONNRESET')), 10);
            }
        },
    });
    return s;
}

test('V55/resume-1: mid-download drop + Accept-Ranges → Range resume, 206, byte-identical file', async () => {
    const before = mediaDirFiles();
    const ranges = [];
    let calls = 0;
    const httpGet = async (url, opts) => {
        calls++;
        const range = opts?.headers?.Range || null;
        ranges.push(range);
        if (range) {
            const start = Number(String(range).match(/bytes=(\d+)-/)?.[1]);
            assert.equal(start, CUT_AT, 'resume must start exactly where the first stream died');
            return { data: Readable.from([FULL.subarray(start)]), headers: {}, status: 206 };
        }
        return { data: failingStream(FULL.subarray(0, CUT_AT)), headers: {} };
    };
    let res = null;
    try {
        res = await apkEngine.downloadApk({
            url: 'https://example.invalid/app.apk',
            fileName: 'resume-test.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: true,
        });
        assert.equal(calls, 2, 'one initial GET + one resume GET');
        assert.deepEqual(ranges, [null, `bytes=${CUT_AT}-`]);
        assert.equal(res.sizeBytes, FULL.length);
        assert.deepEqual(fs.readFileSync(res.diskPath), FULL, 'resumed file is byte-identical');
    } finally {
        if (res) await res.cleanupFile();
    }
    assert.deepEqual(leftovers(before), [], 'no files left behind');
});

test('V55/resume-2: no Accept-Ranges → no retry, error, partial deleted', async () => {
    const before = mediaDirFiles();
    let calls = 0;
    const httpGet = async () => {
        calls++;
        return { data: failingStream(FULL.subarray(0, CUT_AT)), headers: {} };
    };
    await assert.rejects(
        apkEngine.downloadApk({
            url: 'https://example.invalid/app.apk',
            fileName: 'no-resume-test.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: false,
        }),
        (e) => e && e.code === 'DOWNLOAD_FAILED',
        'without Accept-Ranges the drop must fail, not retry'
    );
    assert.equal(calls, 1, 'exactly one GET — no resume attempted');
    assert.deepEqual(leftovers(before), [], 'partial file must be deleted');
});

test('V55/resume-3: resume cap is 2 — a third drop fails after 3 GETs', async () => {
    const before = mediaDirFiles();
    let calls = 0;
    const httpGet = async (url, opts) => {
        calls++;
        // Every attempt dies after the first 4000 bytes (resume or not).
        return { data: failingStream(FULL.subarray(0, 4000)), headers: {}, status: opts?.headers?.Range ? 206 : 200 };
    };
    await assert.rejects(
        apkEngine.downloadApk({
            url: 'https://example.invalid/app.apk',
            fileName: 'cap-test.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: true,
        }),
        (e) => e && e.code === 'DOWNLOAD_FAILED'
    );
    assert.equal(calls, 3, '1 initial + 2 resumes, then stop');
    assert.deepEqual(leftovers(before), [], 'partial file must be deleted');
});

test('V55/resume-4: resume refused (200 to a Range request) fails honestly, no corrupt append', async () => {
    const before = mediaDirFiles();
    let calls = 0;
    const httpGet = async (url, opts) => {
        calls++;
        if (opts?.headers?.Range) {
            // Server ignores Range and answers 200 with the FULL body —
            // appending it would corrupt the file, so the engine refuses.
            return { data: Readable.from([FULL]), headers: {}, status: 200 };
        }
        return { data: failingStream(FULL.subarray(0, CUT_AT)), headers: {} };
    };
    await assert.rejects(
        apkEngine.downloadApk({
            url: 'https://example.invalid/app.apk',
            fileName: 'refused-test.apk',
            sizeBytes: FULL.length,
            httpGet,
            acceptRanges: true,
        }),
        (e) => e && e.code === 'DOWNLOAD_FAILED',
        'a 200 answer to a Range request must fail, not append a full body'
    );
    assert.equal(calls, 2);
    assert.deepEqual(leftovers(before), [], 'partial file must be deleted');
});

test('V55/resume-5: per-package single-flight — one httpGet, same diskPath, refcounted cleanup', async () => {
    const before = mediaDirFiles();
    let calls = 0;
    const httpGet = async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 30));
        return { data: Readable.from([FULL]), headers: {} };
    };
    const opts = {
        url: 'https://example.invalid/shared.apk',
        fileName: 'shared-test.apk',
        sizeBytes: FULL.length,
        httpGet,
        acceptRanges: false,
    };
    const [a, b] = await Promise.all([apkEngine.downloadApk(opts), apkEngine.downloadApk(opts)]);
    assert.equal(calls, 1, 'two concurrent downloads of the same package share one GET');
    assert.equal(a.diskPath, b.diskPath, 'same disk file');
    assert.deepEqual(fs.readFileSync(a.diskPath), FULL);
    assert.equal(apkEngine._flightSize(), 1, 'one flight entry while both hold it');
    await a.cleanupFile();
    assert.ok(fs.existsSync(a.diskPath), 'first cleanup only drops the refcount — file stays for the second holder');
    assert.equal(apkEngine._flightSize(), 1);
    await b.cleanupFile();
    assert.ok(!fs.existsSync(a.diskPath), 'last cleanup unlinks the shared file');
    assert.equal(apkEngine._flightSize(), 0);
    assert.deepEqual(leftovers(before), [], 'no files left behind');
});

test('V55/resume-6: different packages do NOT share a flight', async () => {
    const before = mediaDirFiles();
    let calls = 0;
    const httpGet = async () => {
        calls++;
        return { data: Readable.from([FULL]), headers: {} };
    };
    const [a, b] = await Promise.all([
        apkEngine.downloadApk({ url: 'https://example.invalid/one.apk', fileName: 'one.apk', sizeBytes: FULL.length, httpGet, acceptRanges: false }),
        apkEngine.downloadApk({ url: 'https://example.invalid/two.apk', fileName: 'two.apk', sizeBytes: FULL.length, httpGet, acceptRanges: false }),
    ]);
    try {
        assert.equal(calls, 2, 'different packages download separately');
        assert.notEqual(a.diskPath, b.diskPath);
    } finally {
        await a.cleanupFile();
        await b.cleanupFile();
    }
    assert.deepEqual(leftovers(before), [], 'no files left behind');
});
