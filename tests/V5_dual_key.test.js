'use strict';
/**
 * V5 §9 — dual-key rotation (Leonardo + Neoxr, env-only, mocked network).
 *
 * কভার করে:
 *   - parseKeyList: কমা-স্প্লিট, trim, খালি-অংশ বাদ।
 *   - rotator: 401/403-এ পরের চাবি (wrap-সহ), success-এ live index,
 *     সব চাবি ফেল করলে শেষ এরর, non-auth এররে সাথে সাথে throw,
 *     চাবি না-থাকলে null; fallback env var (REMINI_API_KEY)।
 *   - Leonardo v2 sync (removeBgViaLeonardo): URL/BASE64 রেফারেন্স,
 *     results[].url / dataB64, খালি results → throw, 401-rotation,
 *     চাবি না-থাকলে null (Sharp ফলব্যাকের পথ খোলা)।
 *   - Neoxr (enhanceViaProvider): 401-rotation, চাবি না-থাকলে null।
 *   - .doctor health (getApiKeyHealth): সংখ্যা + live index, মান নয়।
 *   - source guard: সোর্সে হার্ডকোড চাবি নেই; remove.bg মৃত — কোথাও
 *     api.remove.bg / REMOVEBG_API_KEY নেই; চাবি শুধু env-var নামে।
 *
 * Module-dependent (sharp/axios): না থাকলে exit 0 (SKIP)।
 */
let sharp;
try {
    sharp = require('sharp');
} catch {
    console.log('[V5_dual_key] skip: sharp not installed');
    process.exit(0);
}
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[V5_dual_key] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { parseKeyList, isAuthError, createKeyRotator, getRotator, getApiKeyHealth, _resetRotators } = require('../lib/media/apiKeyRotator');
const removebg = require('../commands/removebg');
const remini = require('../commands/remini');

const ENV_KEYS = ['LEONARDO_API_KEY', 'NEOXR_API_KEY', 'REMINI_API_KEY', 'REMINI_PROVIDER_URL'];
const savedEnv = {};
for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
function restoreEnv() {
    for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
    _resetRotators();
}

function authFail(status = 401) {
    const e = new Error('Request failed with status code ' + status);
    e.response = { status };
    return e;
}
const IMG = Buffer.from('fake-image-bytes-0123456789');

// ---------- parseKeyList ----------

test('parseKeyList: comma-split, trim, empty-drop', () => {
    assert.deepEqual(parseKeyList('a,b'), ['a', 'b']);
    assert.deepEqual(parseKeyList('a, ,b,, '), ['a', 'b']);
    assert.deepEqual(parseKeyList('  key-1 ,key_2  '), ['key-1', 'key_2']);
    assert.deepEqual(parseKeyList(''), []);
    assert.deepEqual(parseKeyList(' , , '), []);
    assert.deepEqual(parseKeyList(null), []);
    assert.deepEqual(parseKeyList(undefined), []);
    assert.deepEqual(parseKeyList('single'), ['single']);
});

test('isAuthError: only 401/403', () => {
    assert.equal(isAuthError(authFail(401)), true);
    assert.equal(isAuthError(authFail(403)), true);
    assert.equal(isAuthError(authFail(429)), false);
    assert.equal(isAuthError(authFail(500)), false);
    assert.equal(isAuthError(new Error('boom')), false);
    assert.equal(isAuthError(null), false);
});

// ---------- rotator ----------

test('rotator: no keys -> tryKeys returns null, liveIndex null', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: {} });
    assert.deepEqual(r.keys(), []);
    assert.equal(r.liveIndex(), null);
    assert.deepEqual(r.health(), { envVar: 'LEONARDO_API_KEY', configured: 0, liveIndex: null });
    let called = 0;
    assert.equal(await r.tryKeys(async () => { called++; return 'x'; }), null);
    assert.equal(called, 0);
});

test('rotator: success on first key keeps liveIndex 0', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: { LEONARDO_API_KEY: 'k1,k2' } });
    assert.deepEqual(r.keys(), ['k1', 'k2']);
    const out = await r.tryKeys(async (key, idx) => key + ':' + idx);
    assert.equal(out, 'k1:0');
    assert.equal(r.liveIndex(), 0);
});

test('rotator: 401 moves to next key, liveIndex updates', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: { LEONARDO_API_KEY: 'bad,good' } });
    const seen = [];
    const out = await r.tryKeys(async (key) => {
        seen.push(key);
        if (key === 'bad') throw authFail(401);
        return 'ok-' + key;
    });
    assert.equal(out, 'ok-good');
    assert.deepEqual(seen, ['bad', 'good']);
    assert.equal(r.liveIndex(), 1);
});

test('rotator: wraps from live index (bad second key -> first key)', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: { LEONARDO_API_KEY: 'first,second' } });
    // live -> 1
    await r.tryKeys(async (key) => {
        if (key === 'first') throw authFail(401);
        return 'ok';
    });
    assert.equal(r.liveIndex(), 1);
    // live=1 থেকে শুরু: second 401 দিলে wrap হয়ে first-এ যায়
    const seen = [];
    const out = await r.tryKeys(async (key) => {
        seen.push(key);
        if (key === 'second') throw authFail(403);
        return 'ok-' + key;
    });
    assert.equal(out, 'ok-first');
    assert.deepEqual(seen, ['second', 'first']);
    assert.equal(r.liveIndex(), 0);
});

test('rotator: all keys 401 -> throws last error, annotated', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: { LEONARDO_API_KEY: 'x,y' } });
    await assert.rejects(
        r.tryKeys(async () => { throw authFail(401); }),
        (err) => err.response.status === 401 && err.allKeysFailed === true
    );
});

test('rotator: non-auth error throws immediately, no rotation', async () => {
    const r = createKeyRotator('LEONARDO_API_KEY', { env: { LEONARDO_API_KEY: 'x,y' } });
    let calls = 0;
    await assert.rejects(
        r.tryKeys(async () => { calls++; throw authFail(500); }),
        (err) => err.response.status === 500
    );
    assert.equal(calls, 1);
});

test('rotator: fallback env var joins the list; duplicates dropped', async () => {
    const r = createKeyRotator('NEOXR_API_KEY', { env: { NEOXR_API_KEY: 'n1, n2', REMINI_API_KEY: 'n2,legacy' } });
    assert.deepEqual(r.keys(), ['n1', 'n2', 'legacy']);
});

test('rotator: allowEmpty calls fn once with empty key', async () => {
    const r = createKeyRotator('NEOXR_API_KEY', { env: {} });
    const out = await r.tryKeys(async (key, idx) => 'key=[' + key + '] idx=' + idx, { allowEmpty: true });
    assert.equal(out, 'key=[] idx=-1');
});

// ---------- Leonardo v2 sync ----------

test('leonardo: no key -> null (Sharp fallback path stays open)', async (t) => {
    t.after(restoreEnv);
    delete process.env.LEONARDO_API_KEY;
    let posts = 0;
    const out = await removebg.removeBgViaLeonardo(IMG, null, {
        httpPost: async () => { posts++; return {}; }
    });
    assert.equal(out, null);
    assert.equal(posts, 0);
});

test('leonardo: URL reference + results[].url fetched', async (t) => {
    t.after(restoreEnv);
    process.env.LEONARDO_API_KEY = 'leo-1';
    const posts = [];
    const out = await removebg.removeBgViaLeonardo(IMG, 'https://example.com/a.jpg', {
        httpPost: async (url, body, config) => {
            posts.push({ url, body, config });
            return { data: { results: [{ url: 'https://cdn.example/out.png', contentType: 'image/png' }] } };
        },
        httpGet: async (url) => {
            assert.equal(url, 'https://cdn.example/out.png');
            return { status: 200, data: Buffer.from('PNG-OUT') };
        }
    });
    assert.ok(Buffer.isBuffer(out));
    assert.equal(out.toString(), 'PNG-OUT');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, 'https://cloud.leonardo.ai/api/rest/v2/generationssync');
    assert.equal(posts[0].body.model, 'remove-bg');
    assert.equal(posts[0].body.ephemeral, true);
    assert.equal(posts[0].body.public, false);
    const ref = posts[0].body.parameters.guidances.image_reference[0].image;
    assert.equal(ref.type, 'URL');
    assert.equal(ref.url, 'https://example.com/a.jpg');
    assert.equal(posts[0].config.headers.Authorization, 'Bearer leo-1');
});

test('leonardo: bytes -> BASE64 reference + dataB64 result', async (t) => {
    t.after(restoreEnv);
    process.env.LEONARDO_API_KEY = 'leo-1';
    let bodySeen = null;
    const out = await removebg.removeBgViaLeonardo(IMG, null, {
        httpPost: async (url, body) => {
            bodySeen = body;
            return { data: { results: [{ dataB64: Buffer.from('PNG-B64').toString('base64') }] } };
        },
        httpGet: async () => { throw new Error('must not fetch when dataB64 present'); }
    });
    assert.equal(out.toString(), 'PNG-B64');
    const ref = bodySeen.parameters.guidances.image_reference[0].image;
    assert.equal(ref.type, 'BASE64');
    assert.equal(ref.data, IMG.toString('base64'));
});

test('leonardo: empty results -> throws leonardo-empty-result', async (t) => {
    t.after(restoreEnv);
    process.env.LEONARDO_API_KEY = 'leo-1';
    await assert.rejects(
        removebg.removeBgViaLeonardo(IMG, null, {
            httpPost: async () => ({ data: { results: [] } })
        }),
        (err) => err.code === 'leonardo-empty-result'
    );
});

test('leonardo: 401 on first key rotates to second key', async (t) => {
    t.after(restoreEnv);
    process.env.LEONARDO_API_KEY = 'leo-bad,leo-good';
    const auths = [];
    const out = await removebg.removeBgViaLeonardo(IMG, null, {
        httpPost: async (url, body, config) => {
            auths.push(config.headers.Authorization);
            if (config.headers.Authorization === 'Bearer leo-bad') throw authFail(401);
            return { data: { results: [{ dataB64: Buffer.from('ROTATED').toString('base64') }] } };
        }
    });
    assert.equal(out.toString(), 'ROTATED');
    assert.deepEqual(auths, ['Bearer leo-bad', 'Bearer leo-good']);
});

// ---------- Neoxr rotation ----------

test('neoxr: no keys and no template -> null', async (t) => {
    t.after(restoreEnv);
    delete process.env.NEOXR_API_KEY;
    delete process.env.REMINI_API_KEY;
    delete process.env.REMINI_PROVIDER_URL;
    let calls = 0;
    const out = await remini.enhanceViaProvider('https://example.com/a.jpg', {
        httpGet: async () => { calls++; return {}; }
    });
    assert.equal(out, null);
    assert.equal(calls, 0);
});

test('neoxr: 401 on first key rotates to second key', async (t) => {
    t.after(restoreEnv);
    process.env.NEOXR_API_KEY = 'nx-bad,nx-good';
    const urls = [];
    const out = await remini.enhanceViaProvider('https://example.com/a.jpg', {
        httpGet: async (url) => {
            urls.push(url);
            if (url.includes('apikey=nx-bad')) throw authFail(401);
            return { headers: { 'content-type': 'image/jpeg' }, data: Buffer.from('JPEG-OUT') };
        }
    });
    assert.ok(Buffer.isBuffer(out));
    assert.equal(out.toString(), 'JPEG-OUT');
    assert.equal(urls.length, 2);
    assert.ok(urls[0].includes('apikey=nx-bad'));
    assert.ok(urls[1].includes('apikey=nx-good'));
});

test('neoxr: legacy REMINI_API_KEY works as fallback key', async (t) => {
    t.after(restoreEnv);
    delete process.env.NEOXR_API_KEY;
    process.env.REMINI_API_KEY = 'legacy-key';
    let seenUrl = '';
    const out = await remini.enhanceViaProvider('https://example.com/a.jpg', {
        httpGet: async (url) => {
            seenUrl = url;
            return { headers: { 'content-type': 'image/jpeg' }, data: Buffer.from('LEGACY-OK') };
        }
    });
    assert.equal(out.toString(), 'LEGACY-OK');
    assert.ok(seenUrl.includes('apikey=legacy-key'));
});

// ---------- .doctor health ----------

test('health: counts + live index, never key values', async (t) => {
    t.after(restoreEnv);
    process.env.LEONARDO_API_KEY = 'aaa,bbb';
    process.env.NEOXR_API_KEY = 'n1';
    const h = getApiKeyHealth();
    assert.equal(h.leonardo.configured, 2);
    assert.equal(h.leonardo.liveIndex, 0);
    assert.equal(h.neoxr.configured, 1);
    assert.equal(JSON.stringify(h).includes('aaa'), false);
    assert.equal(JSON.stringify(h).includes('bbb'), false);
    assert.equal(JSON.stringify(h).includes('n1'), false);
});

test('health: empty slots report off', async (t) => {
    t.after(restoreEnv);
    delete process.env.LEONARDO_API_KEY;
    delete process.env.NEOXR_API_KEY;
    delete process.env.REMINI_API_KEY;
    const h = getApiKeyHealth();
    assert.equal(h.leonardo.configured, 0);
    assert.equal(h.leonardo.liveIndex, null);
    assert.equal(h.neoxr.configured, 0);
});

// ---------- source guard ----------

test('source guard: no hardcoded keys, remove.bg fully gone', () => {
    const files = [
        path.join(__dirname, '..', 'lib', 'media', 'apiKeyRotator.js'),
        path.join(__dirname, '..', 'commands', 'removebg.js'),
        path.join(__dirname, '..', 'commands', 'remini.js')
    ];
    for (const f of files) {
        const src = fs.readFileSync(f, 'utf8');
        // মৃত প্রোভাইডারের কোনো চিহ্ন নেই (নামে/এন্ডপয়েন্টে/ env-নামে)।
        assert.equal(src.includes('api.remove.bg'), false, f + ': api.remove.bg survives');
        assert.equal(src.includes('REMOVEBG_API_KEY'), false, f + ': REMOVEBG_API_KEY survives');
        // 40+ অক্ষরের একটানা literal নেই (চাবি-সদৃশ) — URL-এ :// ও / থাকে বলে ধরা পড়ে না।
        assert.equal(/['"][A-Za-z0-9_\-]{40,}['"]/.test(src), false, f + ': key-like literal');
        // Bearer কখনো literal-চাবির সাথে জোড়া নয় — শুধু 'Bearer ' + key।
        assert.equal(/Bearer [A-Za-z0-9]/.test(src), false, f + ': literal Bearer key');
    }
    // চাবি শুধু env-var নাম হিসেবে আসে।
    const rb = fs.readFileSync(files[1], 'utf8');
    assert.ok(rb.includes("getRotator('LEONARDO_API_KEY')"));
    const rm = fs.readFileSync(files[2], 'utf8');
    assert.ok(rm.includes("getRotator('NEOXR_API_KEY')"));
});
