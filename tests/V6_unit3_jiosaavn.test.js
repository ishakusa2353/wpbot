'use strict';
/**
 * v6.0 Unit 3 — JioSaavn direct (tests/V6_unit3_jiosaavn.test.js).
 *
 * পিন করে:
 *  - pure-JS DES (lib/media/desEcb.js): FIPS স্ট্যান্ডার্ড ভেক্টর
 *    (key 133457799BBCDFF1, plain 0123456789ABCDEF →
 *    cipher 85E813540F0AB405) + আসল JioSaavn ভেক্টর (key `38346591`,
 *    VM-এ openssl দিয়ে যাচাই করা base64 → `_96.mp4` URL) + round-trip।
 *  - withQuality: `_96.mp4` → `_320.mp4` / `_160.mp4`।
 *  - pickDirectUrl: encrypted_media_url → 320kbps হলে 320, নইলে 96;
 *    downloadUrl অ্যারে থাকলে ডিক্রিপ্ট করে 320 → 160 → 96।
 *  - searchDirect (mocked fetch): অফিসিয়াল endpoint-আকৃতির JSON →
 *    320k URL; `q=` প্যারামিটার ব্যবহার হয়।
 *  - searchAudio fallback: direct ব্যর্থ হলে saavn.dev wrapper চলে;
 *    দুই পথই ব্যর্থ হলে reject।
 * লাইভ নেটওয়ার্ক নেই — সব HTTP mocked fetchImpl।
 */
process.env.CI = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');

const { encrypt, decrypt } = require('../lib/media/desEcb');
const jiosaavn = require('../lib/jiosaavn');

// আসল JioSaavn ভেক্টর (লাইভ API 2026-12-02, openssl-যাচাইকৃত):
// key `38346591`, base64 ciphertext → 96kbps URL।
const JIO_B64 = 'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy992Gwd1KecK1nsL6rfvdWGEcI/DrUptNMxA/4W1mNqvJ5HI9Trrwnhw7tS9a8Gtq';
const JIO_URL_96 = 'https://aac.saavncdn.com/151/d47f0f0edf55c1ec4ea5633b1ff1ba49_96.mp4';
const JIO_URL_320 = 'https://aac.saavncdn.com/151/d47f0f0edf55c1ec4ea5633b1ff1ba49_320.mp4';

function mockFetchJson(body, { ok = true, status = 200 } = {}) {
    return async (url) => ({
        ok,
        status,
        url: String(url),
        json: async () => (typeof body === 'function' ? body(url) : body),
    });
}

function directJson({ kbps320 = true, title = 'Banjaara' } = {}) {
    return {
        results: [{
            title,
            more_info: { encrypted_media_url: JIO_B64, '320kbps': kbps320 },
        }],
    };
}

test('V6/3.6: DES — FIPS স্ট্যান্ডার্ড ভেক্টর + round-trip', () => {
    const key = Buffer.from('133457799BBCDFF1', 'hex');
    const plain = Buffer.from('0123456789ABCDEF', 'hex');
    const enc = encrypt(plain, key);
    assert.equal(enc.subarray(0, 8).toString('hex'), '85e813540f0ab405');
    assert.equal(decrypt(enc, key).toString('hex'), '0123456789abcdef');
    const rt = decrypt(encrypt(Buffer.from('hello des round-trip', 'utf8'), '38346591'), '38346591');
    assert.equal(rt.toString('utf8'), 'hello des round-trip');
    assert.throws(() => decrypt(Buffer.from('short', 'utf8'), '38346591'), /multiple of 8/);
    assert.throws(() => encrypt(Buffer.from('x'), 'short'), /exactly 8 bytes/);
});

test('V6/3.7: DES — আসল JioSaavn ভেক্টর ডিক্রিপ্ট হয়', () => {
    assert.equal(jiosaavn.decryptMediaUrl(JIO_B64), JIO_URL_96);
    assert.throws(() => jiosaavn.decryptMediaUrl('!!!not-base64!!!'), /not a URL|multiple of 8/);
    assert.throws(() => jiosaavn.decryptMediaUrl(''), /empty/);
});

test('V6/3.8: withQuality — 96 → 320/160, suffix না মিললে অপরিবর্তিত', () => {
    assert.equal(jiosaavn.withQuality(JIO_URL_96, 320), JIO_URL_320);
    assert.equal(jiosaavn.withQuality(JIO_URL_96, 160), JIO_URL_96.replace('_96.mp4', '_160.mp4'));
    assert.equal(jiosaavn.withQuality(JIO_URL_96, 96), JIO_URL_96);
    assert.equal(jiosaavn.withQuality('https://x.example.com/song.mp3', 320), 'https://x.example.com/song.mp3');
});

test('V6/3.9: pickDirectUrl — 320kbps হলে 320, নইলে 96', () => {
    const song320 = { more_info: { encrypted_media_url: JIO_B64, '320kbps': true } };
    assert.equal(jiosaavn.pickDirectUrl(song320), JIO_URL_320);
    const song96 = { more_info: { encrypted_media_url: JIO_B64, '320kbps': false } };
    assert.equal(jiosaavn.pickDirectUrl(song96), JIO_URL_96);
    const songStr = { more_info: { encrypted_media_url: JIO_B64, '320kbps': 'true' } };
    assert.equal(jiosaavn.pickDirectUrl(songStr), JIO_URL_320);
    assert.throws(() => jiosaavn.pickDirectUrl({ more_info: {} }), /empty encrypted/);
});

test('V6/3.10: pickDirectUrl — downloadUrl অ্যারে ডিক্রিপ্ট করে 320 বাছে', () => {
    const enc96 = Buffer.from(encrypt(Buffer.from(JIO_URL_96, 'utf8'), '38346591')).toString('base64');
    const enc320 = Buffer.from(encrypt(Buffer.from(JIO_URL_320, 'utf8'), '38346591')).toString('base64');
    const song = {
        downloadUrl: [
            { quality: '96kbps', link: enc96 },
            { quality: '320kbps', link: enc320 },
        ],
        more_info: { encrypted_media_url: JIO_B64, '320kbps': false },
    };
    assert.equal(jiosaavn.pickDirectUrl(song), JIO_URL_320);
    const songOnly96 = {
        downloadUrl: [{ quality: '96kbps', link: enc96 }],
        more_info: { encrypted_media_url: JIO_B64, '320kbps': false },
    };
    assert.equal(jiosaavn.pickDirectUrl(songOnly96), JIO_URL_96);
});

test('V6/3.11: searchDirect (mocked) — অফিসিয়াল endpoint → 320k URL', async () => {
    const seen = [];
    const fetchImpl = mockFetchJson(directJson({ kbps320: true }));
    const wrapped = async (url, opts) => { seen.push(String(url)); return fetchImpl(url, opts); };
    const r = await jiosaavn.searchDirect('Banjaara', { timeoutMs: 5000, fetchImpl: wrapped });
    assert.equal(r.url, JIO_URL_320);
    assert.equal(r.title, 'Banjaara');
    assert.equal(r.provider, 'JioSaavn');
    assert.ok(seen[0].includes('jiosaavn.com/api.php'), 'অফিসিয়াল endpoint');
    assert.ok(seen[0].includes('__call=search.getResults'), 'search.getResults কল');
    assert.ok(seen[0].includes('q=Banjaara'), 'প্যারামিটার q= (query= নয়)');
    assert.ok(!seen[0].includes('query='), 'query= প্যারামিটার নেই');
    // 320kbps false হলে 96 URL।
    const r96 = await jiosaavn.searchDirect('Banjaara', {
        timeoutMs: 5000,
        fetchImpl: mockFetchJson(directJson({ kbps320: false })),
    });
    assert.equal(r96.url, JIO_URL_96);
});

test('V6/3.12: searchDirect — খালি ফল / HTTP এরর → reject', async () => {
    await assert.rejects(
        () => jiosaavn.searchDirect('zzz-no-such-song', { timeoutMs: 5000, fetchImpl: mockFetchJson({ results: [] }) }),
        /no songs/
    );
    await assert.rejects(
        () => jiosaavn.searchDirect('Banjaara', { timeoutMs: 5000, fetchImpl: mockFetchJson({}, { ok: false, status: 403 }) }),
        /HTTP 403/
    );
    await assert.rejects(() => jiosaavn.searchDirect('', { timeoutMs: 5000, fetchImpl: mockFetchJson({}) }), /empty/);
});

test('V6/3.13: searchAudio — direct ব্যর্থ হলে wrapper fallback, দুটোই ব্যর্থ হলে reject', async () => {
    const wrapperJson = {
        data: { results: [{ name: 'Banjaara (wrapper)', downloadUrl: [{ quality: '320kbps', url: 'https://wrapper.example.com/banjaara320.mp3' }] }] },
    };
    const fetchImpl = async (url) => {
        if (String(url).includes('jiosaavn.com')) throw new Error('direct down');
        if (String(url).includes('saavn.dev')) return { ok: true, status: 200, json: async () => wrapperJson };
        throw new Error(`unexpected URL ${url}`);
    };
    const r = await jiosaavn.searchAudio('Banjaara', { timeoutMs: 5000, fetchImpl });
    assert.equal(r.url, 'https://wrapper.example.com/banjaara320.mp3');
    assert.equal(r.title, 'Banjaara (wrapper)');
    // দুই পথই ব্যর্থ → reject।
    await assert.rejects(
        () => jiosaavn.searchAudio('Banjaara', {
            timeoutMs: 5000,
            fetchImpl: async () => { throw new Error('all down'); },
        }),
        /all down/
    );
});

test('V6/3.14: getBase — ডিফল্ট saavn.dev', () => {
    assert.equal(typeof jiosaavn.getBase(), 'string');
    if (!process.env.JIOSAAVN_API_URL) assert.ok(jiosaavn.getBase().includes('saavn.dev'));
});
