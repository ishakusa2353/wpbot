'use strict';
/**
 * Shotfix O3 — Mahiru /api/formats ফিক্সের টেস্ট (Banjaara লাইভ-প্রোবের প্রমাণ)।
 *   বাগ ১: /api/formats-কে ?id= দিয়ে ডাকা হতো — সার্ভার 400
 *     "Missing YouTube url." দেয়; সঠিক প্যারাম ?url=<full watch URL>।
 *   বাগ ২: formats এন্ট্রিতে `url` নয়, `download` ফিল্ড থাকে —
 *     পুরনো picker শুধু f.url দেখত বলে কাজের URL থাকতেও '' ফিরত।
 *   বাগ ৩: /api/formats লাইভে ~11–13s নেয় — 9.5s এন্ডপয়েন্ট ক্যাপ ও
 *     10s চেইন বাজেটে মরে যেত (এই ফাইলে ক্যাপের সংখ্যা ধরা হয় না —
 *     লাইভ-প্রোবই প্রমাণ; এখানে শুধু প্যারাম + পিকিং + প্লাম্বিং)।
 * .play স্থায়ী ফিক্স (2026-12-01): অডিও মোড এখন formats-FIRST —
 *   /api/video-র দুটি 404 এন্ডপয়েন্ট অডিওতে আর ডাকা হয় না (O3/2)।
 * লাইভ নেটওয়ার্ক ব্যবহার করা হয় না — global fetch স্টাব।
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const backupAI = require('../lib/backupAI');
const mp = require('../lib/mediaProviders');

const realFetch = globalThis.fetch;

// Banjaara (0NFxcNheoLc) — আসল /api/formats?url= রেসপন্সের আকৃতি (2026-12-01)।
const FORMATS_PAYLOAD = {
    success: true,
    formats: [
        { label: '360p MP4', size: '', kind: 'video+audio', download: 'https://xrahat-devv.vercel.app/dugjboukha', ext: 'm4a', mimeType: '' },
        { label: 'M4A Audio · 49 kbps', size: '1.94 MB', kind: 'audio', download: 'https://xrahat-devv.vercel.app/gcfebrdbsk', ext: 'm4a', mimeType: '' }
    ],
    providers: ['Original YouTube API']
};

function jsonRes({ status = 200, body = {} } = {}) {
    const buf = Buffer.from(JSON.stringify(body));
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: {
            get: (name) => {
                const n = String(name).toLowerCase();
                if (n === 'content-type') return 'application/json';
                if (n === 'content-length') return String(buf.length);
                return null;
            }
        },
        arrayBuffer: async () => buf,
        body: null
    };
}

// /api/video 404 + /api/formats?url= 200 — Banjaara-র আসল আচরণ।
function mahiruStub(seen) {
    return async (url) => {
        seen.push(String(url));
        if (String(url).includes('/api/formats')) return jsonRes({ status: 200, body: FORMATS_PAYLOAD });
        if (String(url).includes('/api/video')) {
            return jsonRes({ status: 404, body: { success: false, error: 'Video not found or unavailable.' } });
        }
        return jsonRes({ status: 404, body: { success: false, error: 'not found' } });
    };
}

function freshState() {
    backupAI.resetBackupCooldown();
    backupAI.clearBackupCaches();
}

test('O3/1: resolveMahiruMediaUrl video — /api/video 404-এর পর /api/formats?url= থেকে 360p MP4 URL + quality', async () => {
    freshState();
    const seen = [];
    globalThis.fetch = mahiruStub(seen);
    try {
        const r = await backupAI.resolveMahiruMediaUrl('https://www.youtube.com/watch?v=0NFxcNheoLc', { mode: 'video', quality: '360p', timeoutMs: 15000 });
        assert.equal(r.url, 'https://xrahat-devv.vercel.app/dugjboukha');
        assert.equal(r.provider, 'FormatAPI');
        assert.equal(r.quality, '360p');
        assert.ok(seen.some((u) => u.includes('/api/formats?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D0NFxcNheoLc')), `formats ?url= ডাকা হয়নি: ${seen.join(' | ')}`);
        assert.ok(!seen.some((u) => u.includes('/api/formats?id=')), `পুরনো ?id= এখনো ডাকা হচ্ছে: ${seen.join(' | ')}`);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('O3/2: resolveMahiruMediaUrl audio — একই payload থেকে M4A অডিও URL; formats-FIRST, /api/video ডাকা হয় না', async () => {
    freshState();
    const seen = [];
    globalThis.fetch = mahiruStub(seen);
    try {
        const r = await backupAI.resolveMahiruMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { mode: 'audio', timeoutMs: 15000 });
        assert.equal(r.url, 'https://xrahat-devv.vercel.app/gcfebrdbsk');
        assert.equal(r.provider, 'FormatAPI');
        assert.ok(seen.some((u) => u.includes('/api/formats?url=')), 'formats ?url= ডাকা হয়নি');
        assert.ok(!seen.some((u) => u.includes('/api/video')), `অডিও মোডে /api/video ডাকা যাবে না: ${seen.join(' | ')}`);
        assert.equal(seen.filter((u) => u.includes('/api/formats')).length, 1, 'অডিওতে formats ঠিক একবার ডাকা উচিত');
    } finally {
        globalThis.fetch = realFetch;
    }
});

// v7.5 U3 (§2) — FormatAPI HARD RULE: 360p-only FormatAPI can NEVER
// serve a ≥720p request. The old test pinned the opposite (720p চাইলে
// 360p-ই ফেরত) — that best-effort downgrade IS the false-HD bug, so
// the test now asserts the step FAILS (throws) instead of serving the
// 360p URL, and the formats endpoint was still consulted (the rule was
// exercised, not a stub artifact).
test('O3/3: 720p চাইলে শুধু 360p থাকলে FormatAPI কিছুই দেয় না — ধাপ ব্যর্থ হয়', async () => {
    freshState();
    const seen = [];
    globalThis.fetch = mahiruStub(seen);
    let err = null;
    try {
        await backupAI.resolveMahiruMediaUrl('https://www.youtube.com/watch?v=3G8e8JFrF-A', { mode: 'video', quality: '720p', timeoutMs: 15000 });
    } catch (e) { err = e; } finally {
        globalThis.fetch = realFetch;
    }
    assert.ok(err, '360p-only formats must NOT satisfy a 720p request');
    assert.ok(seen.some((u) => u.includes('/api/formats?url=')), 'formats endpoint was consulted');
});

test('O3/3b: 720p চাইলে আসল 720p ফরম্যাট থাকলে সেটাই ফেরত (ফিল্টার আসল HD আটকায় না)', async () => {
    freshState();
    const seen = [];
    const payload720 = {
        success: true,
        formats: [
            { label: '360p MP4', kind: 'video+audio', download: 'https://xrahat-devv.vercel.app/dugjboukha', ext: 'm4a', mimeType: '' },
            { label: '720p MP4', kind: 'video+audio', download: 'https://xrahat-devv.vercel.app/hd720file', ext: 'mp4', mimeType: 'video/mp4' },
        ],
        providers: ['Original YouTube API'],
    };
    globalThis.fetch = async (url) => {
        seen.push(String(url));
        if (String(url).includes('/api/formats')) return jsonRes({ status: 200, body: payload720 });
        return jsonRes({ status: 404, body: { success: false, error: 'Video not found or unavailable.' } });
    };
    try {
        const r = await backupAI.resolveMahiruMediaUrl('https://www.youtube.com/watch?v=3G8e8JFrF-A', { mode: 'video', quality: '720p', timeoutMs: 15000 });
        assert.equal(r.url, 'https://xrahat-devv.vercel.app/hd720file');
        assert.equal(r.quality, '720p');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('O3/4: পুরনো আকৃতি (formats-এ url ফিল্ড) এখনো কাজ করে', async () => {
    freshState();
    const oldPayload = {
        success: true,
        formats: [
            { label: '360p', quality: '360p', url: 'https://example.com/v360.mp4', mimeType: 'video/mp4' },
            { label: 'audio', url: 'https://example.com/a.mp3', mimeType: 'audio/mpeg' }
        ]
    };
    globalThis.fetch = async (url) => {
        if (String(url).includes('/api/formats')) return jsonRes({ status: 200, body: oldPayload });
        return jsonRes({ status: 404, body: { success: false, error: 'Video not found.' } });
    };
    try {
        const r = await backupAI.resolveMahiruMediaUrl('https://www.youtube.com/watch?v=vLVVeaKageI', { mode: 'video', quality: '360p', timeoutMs: 15000 });
        assert.equal(r.url, 'https://example.com/v360.mp4');
        assert.equal(r.quality, '360p');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('O3/5: getYoutubeFormatsMahiru — /api/formats?url= ডাকে, ?id= নয়', async () => {
    freshState();
    const seen = [];
    globalThis.fetch = async (url) => {
        seen.push(String(url));
        return jsonRes({ status: 200, body: FORMATS_PAYLOAD });
    };
    try {
        const data = await backupAI.getYoutubeFormatsMahiru('https://www.youtube.com/watch?v=0NFxcNheoLc', 12000);
        assert.ok(Array.isArray(data.formats) && data.formats.length === 2);
        assert.ok(seen.some((u) => u.includes('/api/formats?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D0NFxcNheoLc')), `?url= ডাকা হয়নি: ${seen.join(' | ')}`);
        assert.ok(!seen.some((u) => u.includes('/api/formats?id=')), 'পুরনো ?id= এখনো ডাকা হচ্ছে');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('O3/6: mediaProviders.resolveYouTubeVideo — FormatAPI URL + quality চেইন পেরিয়ে আসে', async () => {
    const probeFetch = async () => ({
        ok: true,
        status: 200,
        headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? 'video/mp4' : (String(n).toLowerCase() === 'content-length' ? '14498750' : null)) },
        body: { cancel: async () => {} }
    });
    const deps = {
        backupAI: {
            resolveMahiruMediaUrl: async () => ({
                url: 'https://xrahat-devv.vercel.app/dugjboukha',
                download: 'https://xrahat-devv.vercel.app/dugjboukha',
                title: 'Banjaara Full Video Song',
                provider: 'FormatAPI',
                quality: '360p'
            })
        },
        fetchImpl: probeFetch,
        perProviderTimeoutMs: 5000,
        totalBudgetMs: 10000
    };
    const r = await mp.resolveYouTubeVideo('https://www.youtube.com/watch?v=0NFxcNheoLc', '720p', deps);
    assert.equal(r.url, 'https://xrahat-devv.vercel.app/dugjboukha');
    assert.equal(r.provider, 'FormatAPI');
    assert.equal(r.quality, '360p');
});
