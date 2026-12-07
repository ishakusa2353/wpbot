'use strict';
/**
 * Maya v6.0 Unit 4 — ytdl-core অপসারণ গার্ড (lib/mediaResolve চেইন)।
 *
 * পিন করে:
 *   1. package.json + lockfile-র direct deps-এ আর ytdl-core নেই
 *      (@distube/ytdl-core, ytdl-core, youtubedl-core — তিনটেই)।
 *   2. lockfile-এ node_modules/@distube/ytdl-core থেকেই যায় —
 *      ruhend-scraper (commands/igs.js, instagram.js, tiktok.js-এর
 *      igdl/ttdl) top-level-এ require('@distube/ytdl-core') করে;
 *      ওটা মুছলে বট বুটেই মরতো। npm uninstall --package-lock-only
 *      এটাকে transitive dep হিসেবে রেখেছে — এই পিন সেই ফাঁদ ধরে।
 *   3. lib/ytdl2.js ফাইল নেই; api.ytdlSongDownload এক্সপোর্ট নেই।
 *   4. চেইন এখন ৬ প্রোভাইডার: Wave 2 + Tail 4
 *      [JioSaavn, FormatAPI, SoundCloud, Innertube], স্লট
 *      [12000, 20000, 40000, 20000]।
 *   5. Innertube-ই এখন একমাত্র self-hosted YouTube পথ: তার
 *      googlevideo URL (selfHosted: true) IP-lock ছাড় পেয়ে গৃহীত
 *      হয়; ছাড় ছাড়া একই URL 'IP-locked CDN' হয়ে রিজেক্ট হয়।
 *
 * Plain node:test + node:assert/strict. node_modules-সহ চালাতে হবে
 * (lib/api axios চায়, lib/mediaResolve yt-search চায়)।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mediaResolve = require('../lib/mediaResolve');

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const GOOGLEVIDEO_URL = 'https://rr2---sn-a5mekned.googlevideo.com/videoplayback?expire=1700000000&ip=1.2.3.4&sig=abc123';

// Probe stub: every HEAD/GET probe sees a valid 1MB audio/mpeg response.
function probeFetch() {
    return {
        ok: true,
        status: 200,
        headers: {
            get: (h) => {
                const k = String(h).toLowerCase();
                if (k === 'content-type') return 'audio/mpeg';
                if (k === 'content-length') return '1048576';
                return null;
            }
        },
        body: { cancel: async () => {} },
        json: async () => ({})
    };
}

function readJson(rel) {
    return JSON.parse(fs.readFileSync(path.join(APP_ROOT, rel), 'utf8'));
}

test('V6/4.1: package.json-এ ytdl-core পরিবার নেই — direct dep শূন্য', () => {
    const pkg = readJson('package.json');
    for (const dead of ['@distube/ytdl-core', 'ytdl-core', 'youtubedl-core']) {
        assert.equal(pkg.dependencies?.[dead], undefined, `package.json-এ ${dead} থাকবে না`);
        assert.equal(pkg.devDependencies?.[dead], undefined, `devDeps-এ ${dead} থাকবে না`);
    }
    // lockfile-র root deps ম্যাপেও নেই।
    const lock = readJson('package-lock.json');
    for (const dead of ['@distube/ytdl-core', 'ytdl-core', 'youtubedl-core']) {
        assert.equal(lock.packages?.['']?.dependencies?.[dead], undefined, `lockfile root-এ ${dead} থাকবে না`);
    }
    assert.equal(lock.packages?.['node_modules/ytdl-core'], undefined, 'lockfile-এ node_modules/ytdl-core থাকবে না');
    assert.equal(lock.packages?.['node_modules/youtubedl-core'], undefined, 'lockfile-এ node_modules/youtubedl-core থাকবে না');
    assert.equal(lock.packages?.['node_modules/miniget'], undefined, 'miniget-ও orphan — শুধু ytdl-পরিবারই চাইতো');
});

test('V6/4.2: ruhend-scraper-এর transitive @distube/ytdl-core lockfile-এ বেঁচে আছে', () => {
    const lock = readJson('package-lock.json');
    const entry = lock.packages?.['node_modules/@distube/ytdl-core'];
    assert.ok(entry, 'ruhend-scraper-এর জন্য @distube/ytdl-core lockfile-এ থাকা চাই (নইলে igdl/ttdl বুটেই মরবে)');
    assert.equal(entry.version, '5.2.0');
    const ruhend = lock.packages?.['node_modules/ruhend-scraper'];
    assert.ok(ruhend?.dependencies?.['@distube/ytdl-core'], 'ruhend-scraper এখনো @distube/ytdl-core ডিক্লেয়ার করে');
    // আর বটের কোড ওটা require করে না — শুধু ruhend-ই করে।
    const api = require('../lib/api');
    assert.equal(typeof api.ytdlSongDownload, 'undefined', 'api.ytdlSongDownload এক্সপোর্ট আর নেই');
    assert.equal(fs.existsSync(path.join(APP_ROOT, 'lib', 'ytdl2.js')), false, 'lib/ytdl2.js ফাইল আর নেই');
});

test('V6/4.3: চেইন এখন ৬ প্রোভাইডার — Wave 2 + Tail 4, স্লট ঠিক', () => {
    assert.deepEqual(mediaResolve.WAVE_PROVIDER_NAMES, ['Samplecut', 'YtDlp']);
    assert.deepEqual(mediaResolve.TAIL_PROVIDER_NAMES, ['JioSaavn', 'FormatAPI', 'SoundCloud', 'Innertube']);
    assert.deepEqual(mediaResolve.TAIL_TIMEOUT_MS, [12000, 20000, 40000, 20000]);
    assert.ok(!mediaResolve.TAIL_PROVIDER_NAMES.includes('YTDL'), 'Tail-এ YTDL আর নেই');
    assert.equal(
        mediaResolve.WAVE_PROVIDER_NAMES.length + mediaResolve.TAIL_PROVIDER_NAMES.length,
        6,
        'মোট ৬ প্রোভাইডার'
    );
});

test('V6/4.4: Innertube googlevideo URL (selfHosted) IP-lock ছাড় পেয়ে গৃহীত হয়', async () => {
    mediaResolve.clearMediaResolveCaches();
    const fail = (name) => async () => { throw new Error(`${name} down`); };
    const deps = {
        fetchImpl: probeFetch,
        samplecut: fail('Samplecut'),
        ytdlp: fail('YtDlp'),
        formats: fail('FormatAPI'),
        jiosaavn: fail('JioSaavn'),
        soundcloud: fail('SoundCloud'),
        innertube: async () => ({
            kind: 'url', url: GOOGLEVIDEO_URL, title: 'Never Gonna Give You Up',
            provider: 'Innertube', selfHosted: true, mime: 'audio/mp4'
        })
    };
    const audio = await mediaResolve.resolveAudio(VIDEO_URL, { title: 'Paisa', deps });
    assert.equal(audio.provider, 'Innertube');
    assert.equal(audio.url, GOOGLEVIDEO_URL);
    assert.equal(audio.selfHosted, true, 'self-hosted ফ্ল্যাগ ফলাফলে বেঁচে থাকে');
    mediaResolve.clearMediaResolveCaches();
});

test('V6/4.5: selfHosted ছাড়া googlevideo URL IP-locked CDN হয়ে রিজেক্ট হয়', async () => {
    mediaResolve.clearMediaResolveCaches();
    const fail = (name) => async () => { throw new Error(`${name} down`); };
    const deps = {
        fetchImpl: probeFetch,
        samplecut: fail('Samplecut'),
        ytdlp: fail('YtDlp'),
        formats: fail('FormatAPI'),
        jiosaavn: fail('JioSaavn'),
        soundcloud: fail('SoundCloud'),
        innertube: async () => ({
            kind: 'url', url: GOOGLEVIDEO_URL, title: 'Never Gonna Give You Up',
            provider: 'Innertube', mime: 'audio/mp4'
        })
    };
    await assert.rejects(
        () => mediaResolve.resolveAudio(VIDEO_URL, { title: 'Paisa', deps }),
        (err) => {
            const m = String(err?.message || '');
            assert.match(m, /IP-locked CDN/, 'Innertube-এর ছাড়হীন googlevideo URL IP-locked হিসেবে রিজেক্ট হওয়া উচিত');
            assert.match(m, /6টি সার্ভার চেষ্টা করা হয়েছে/);
            return true;
        }
    );
    mediaResolve.clearMediaResolveCaches();
});
