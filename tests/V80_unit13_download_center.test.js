'use strict';
/**
 * Maya v8.0 U13 — Download Center ম্যানিফেস্ট v2 (বিকল্প A:
 * `https://prime-web.netlify.app/downloads.json`)।
 * আসল downloadCenter মডিউল (ইউনিট-পরীক্ষা) — httpGet mock-করা;
 * ডিস্ক-ক্যাশের জন্য tmpdir ব্যবহার করা হয় (repo-র data/ ছোঁয়া হয় না)।
 * কোনো লাইভ নেটওয়ার্ক নয়। এরিয়া-৩ নোটের §7-এর স্কিমা/সিঙ্ক/
 * নিরাপত্তা-তালিকা থেকে নেওয়া (সংক্ষিপ্ত, মূল আচরণগুলো)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dc = require('../lib/media/downloadCenter');

function tmpDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'u13-dc-'));
}
function freshDC() {
    dc.resetDownloadCenterForTests();
    dc.setPathsForTests(tmpDir());
}

function manifestDoc(items, overrides = {}) {
    return {
        manifestVersion: 2,
        generatedAt: '2026-12-02T12:00:00Z',
        site: 'https://prime-web.netlify.app',
        itemCount: items.length,
        items,
        ...overrides,
    };
}
function primeTube() {
    return {
        id: 'prime-tube', name: 'PRIME TUBE', kind: 'apk', version: '3.0.0',
        sizeBytes: 55574528, sizeLabel: '53 MB',
        host: 'prime-web.netlify.app',
        downloadUrl: 'https://prime-web.netlify.app/dl/prime-tube-3.0.0.apk',
        mirrorUrl: null, category: 'PRIME TUBE',
        tags: ['tube', 'video', 'prime'],
        aliases: ['primetube', 'prime tube apk'],
        similar: [], sha256: 'a'.repeat(64), checksumAlgo: 'sha256',
        minAndroid: 8, device: null, official: true,
        updatedAt: '2026-11-16', notes: null,
    };
}
function evolutionX() {
    return {
        id: 'evolution-x-poco-f5', name: 'Evolution X for POCO F5 / marble',
        kind: 'rom', version: '12.2', sizeBytes: 3854733148, sizeLabel: '3.59 GB',
        host: 'prime-web.netlify.app',
        downloadUrl: 'https://prime-web.netlify.app/dl/evolution-x-12.2-marble.zip',
        mirrorUrl: null, category: 'ROM',
        tags: ['evolution', 'evolutionx', 'custom rom', 'aosp'],
        aliases: ['evolution x', 'evox'],
        similar: [], sha256: null, checksumAlgo: 'sha256',
        minAndroid: null, device: 'marble', official: false,
        updatedAt: '2026-09-21',
        notes: 'শুধু POCO F5 (marble)-এ ফ্ল্যাশ করো — ভুল ডিভাইসে ব্রিক হতে পারে।',
    };
}

// --- schema / validation ------------------------------------------------------

test('U13/dc: উদাহরণের দুটি এন্ট্রি পার্স হয়', () => {
    const r = dc.validateManifest(manifestDoc([primeTube(), evolutionX()]));
    assert.equal(r.ok, true);
    assert.equal(r.items.length, 2);
    assert.equal(r.items[0].id, 'prime-tube');
    assert.equal(r.items[1].kind, 'rom');
});

test('U13/dc: manifestVersion 1 / 3 → পুরো ম্যানিফেস্ট বাতিল (fail-closed)', () => {
    for (const v of [1, 3]) {
        const r = dc.validateManifest(manifestDoc([primeTube()], { manifestVersion: v }));
        assert.equal(r.ok, false, `version ${v} বাতিল হওয়া উচিত`);
    }
});

test('U13/dc: itemCount ভুল / items অনুপস্থিত → invalid; items [] → বৈধ খালি', () => {
    assert.equal(dc.validateManifest(manifestDoc([primeTube()], { itemCount: 2 })).ok, false);
    const noItems = manifestDoc([]);
    delete noItems.items;
    assert.equal(dc.validateManifest(noItems).ok, false);
    assert.equal(dc.validateManifest(manifestDoc([])).ok, true);
});

test('U13/dc: বাধ্যতামূলক ফিল্ড নেই / http URL / evil হোস্ট / ভুল sha256 / ভুল kind → শুধু সেই আইটেম বাদ', () => {
    const bad = primeTube();
    delete bad.downloadUrl;
    const httpItem = { ...primeTube(), id: 'http-item', downloadUrl: 'http://prime-web.netlify.app/dl/x.apk' };
    const evilItem = { ...primeTube(), id: 'evil-item', downloadUrl: 'https://evil.example.com/dl/x.apk' };
    const shaItem = { ...primeTube(), id: 'sha-item', sha256: 'not-a-sha256' };
    const kindItem = { ...primeTube(), id: 'kind-item', kind: 'game' };
    const r = dc.validateManifest(manifestDoc([primeTube(), bad, httpItem, evilItem, shaItem, kindItem]));
    // 5/6 বাতিল (>25%) হলে পুরো ম্যানিফেস্ট invalid — তাই আলাদাভাবে যাচাই:
    assert.equal(r.ok, false, '5/6 বাতিল হলে পুরো ম্যানিফেস্ট invalid');
    const r2 = dc.validateManifest(manifestDoc([primeTube(), evolutionX(), bad, { ...primeTube(), id: 'tube-2' }]));
    assert.equal(r2.ok, true, '1/4 বাতিল হলে (25% — সীমার ভেতরে) বাকিরা চলে');
    assert.equal(r2.items.length, 3);
});

test('U13/dc: ডুপ্লিকেট id → পরেরটি বাদ; অজানা ফিল্ড উপেক্ষা', () => {
    const dup = { ...primeTube(), name: 'PRIME TUBE 2' };
    const extra = { ...evolutionX(), futureField: 'ignore-me' };
    const r = dc.validateManifest(manifestDoc([primeTube(), dup, extra, { ...primeTube(), id: 'tube-2' }]));
    assert.equal(r.ok, true);
    assert.equal(r.items.length, 3);
    assert.equal(r.items[0].name, 'PRIME TUBE', 'প্রথমটিই থাকে');
});

test('U13/dc: sizeBytes 0 → "সাইজ অজানা" (ফাইল-পথ বন্ধের চিহ্ন)', () => {
    const zero = { ...primeTube(), sizeBytes: 0 };
    const r = dc.validateManifest(manifestDoc([zero]));
    assert.equal(r.ok, true);
    assert.equal(r.items[0].sizeBytes, 0);
});

// --- fetch / sync -------------------------------------------------------------

function http200Json(doc, headers = {}) {
    return async () => ({
        status: 200,
        headers: { etag: '"etag-1"', 'last-modified': 'Tue, 02 Dec 2026 12:00:00 GMT', ...headers },
        data: Buffer.from(JSON.stringify(doc), 'utf8'),
    });
}

test('U13/dc: 200 + বৈধ JSON → FRESH, in-memory + ডিস্কে atomic-লেখা', async () => {
    freshDC();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u13-dc-disk-'));
    dc.setPathsForTests(dir);
    const r = await dc.fetchManifest({ httpGet: http200Json(manifestDoc([primeTube(), evolutionX()])) });
    assert.equal(r.ok, true);
    assert.equal(r.reason, 'fresh');
    assert.equal(r.items.length, 2);
    assert.equal(r.changed, true);
    assert.ok(fs.existsSync(path.join(dir, 'downloads.json')), 'ডিস্কে downloads.json লেখা হয়েছে');
    assert.ok(fs.existsSync(path.join(dir, 'downloads.meta.json')), 'ডিস্কে meta লেখা হয়েছে');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'downloads.json'), 'utf8'));
    assert.equal(saved.itemCount, 2);
});

test('U13/dc: 304 → ক্যাশ অপরিবর্তিত, ম্যাচ এখনো আসে', async () => {
    freshDC();
    const doc = manifestDoc([primeTube()]);
    await dc.fetchManifest({ httpGet: http200Json(doc) });
    // refreshDownloadCenter জোর করে ফেচ করে (ক্যাডেন্স উপেক্ষা) — 304 আসে।
    const r = await dc.refreshDownloadCenter({
        httpGet: async () => ({ status: 304, headers: {}, data: Buffer.from('') }),
    });
    assert.equal(r.ok, true);
    assert.equal(r.reason, 'not-modified');
    assert.equal(r.changed, false);
    assert.equal(r.items.length, 1);
    const m = await dc.matchDownloadCenter('prime tube', { httpGet: async () => { throw new Error('must not fetch'); } });
    assert.ok(m, 'ক্যাশ থেকে ম্যাচ আসে');
    assert.equal(m.name, 'PRIME TUBE');
});

test('U13/dc: 404 → tier স্কিপ, throw নয়; match null', async () => {
    freshDC();
    const r = await dc.fetchManifest({
        httpGet: async () => ({ status: 404, headers: {}, data: Buffer.from('') }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'not-found');
    const m = await dc.matchDownloadCenter('prime tube', {
        httpGet: async () => ({ status: 404, headers: {}, data: Buffer.from('') }),
    });
    assert.equal(m, null, 'ম্যানিফেস্ট নেই — নীরবে null (পরের tier চলে)');
});

test('U13/dc: invalid JSON → DISCARD, পুরনো ক্যাশ বহাল', async () => {
    freshDC();
    await dc.fetchManifest({ httpGet: http200Json(manifestDoc([primeTube()])) });
    const bad = await dc.refreshDownloadCenter({
        httpGet: async () => ({ status: 200, headers: {}, data: Buffer.from('{not json', 'utf8') }),
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, 'invalid-json');
    const m = await dc.matchDownloadCenter('prime tube', { httpGet: async () => { throw new Error('must not fetch'); } });
    assert.ok(m, 'পুরনো ক্যাশ বহাল — ম্যাচ এখনো আসে');
    assert.equal(m.name, 'PRIME TUBE');
});

test('U13/dc: ম্যানুয়াল refresh — ৫ মিনিটে ১ বারের বেশি হলে rate-limited', async () => {
    freshDC();
    const first = await dc.refreshDownloadCenter({ httpGet: http200Json(manifestDoc([primeTube()])) });
    assert.equal(first.ok, true);
    const second = await dc.refreshDownloadCenter({ httpGet: http200Json(manifestDoc([primeTube()])) });
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'rate-limited');
});

// --- matching -----------------------------------------------------------------

test('U13/dc: alias-ম্যাচ — primetube লিখলে PRIME TUBE মেলে', async () => {
    freshDC();
    await dc.fetchManifest({ httpGet: http200Json(manifestDoc([primeTube(), evolutionX()])) });
    const m = await dc.matchDownloadCenter('primetube', { httpGet: async () => { throw new Error('must not fetch'); } });
    assert.ok(m);
    assert.equal(m.manifestId, 'prime-tube');
    assert.equal(m.source, 'download-center');
    assert.equal(m.kind, 'apk');
    assert.ok(m.url, 'apk kind-এ url থাকে');
});

test('U13/dc: ROM মিললে url null + pageUrl (শুধু লিংক-কার্ড, ফাইল নয়)', async () => {
    freshDC();
    await dc.fetchManifest({ httpGet: http200Json(manifestDoc([primeTube(), evolutionX()])) });
    const m = await dc.matchDownloadCenter('evolution x', { httpGet: async () => { throw new Error('must not fetch'); } });
    assert.ok(m);
    assert.equal(m.kind, 'rom');
    assert.equal(m.url, null, 'ROM কখনো ফাইল হিসেবে যায় না');
    assert.ok(m.pageUrl, 'লিংক-কার্ডের জন্য pageUrl থাকে');
    assert.equal(m.device, 'marble');
    assert.ok((m.notes || '').includes('POCO F5'), 'notes থাকে');
});

test('U13/dc: ম্যানিফেস্ট URL হার্ডকোডড — env দিয়ে বদলানো যায় না', () => {
    assert.equal(dc.MANIFEST_URL, 'https://prime-web.netlify.app/downloads.json');
    assert.equal(dc.MANIFEST_HOST, 'prime-web.netlify.app');
    assert.ok(dc.HOST_ALLOWLIST.includes('prime-web.netlify.app'));
    assert.ok(!dc.HOST_ALLOWLIST.includes('evil.example.com'));
});
