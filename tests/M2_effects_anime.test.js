'use strict';
/**
 * Maya M2 — FEE Effects (৩০) + Anime (১২) আর্গুমেন্ট-স্তর wrapper।
 *
 * Verifies lib/mayaEffectEngine.js + lib/mayaAnimeFee.js + commands/effect.js
 * directly (mock fetch / mock sock — কোনো live network নেই), আর
 * commands/anime.js-এর FEE-delegation source-level (ফাইলটি node-webpmux
 * চায়, node_modules ছাড়া require করা যায় না — তাই require নয়)।
 *
 * Plain node:test + node:assert/strict।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const engine = require('../lib/mayaEffectEngine');
const animeFee = require('../lib/mayaAnimeFee');
const effectCommand = require('../commands/effect');

const EFFECT_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaEffectEngine.js'), 'utf8');
const ANIME_LIB_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'mayaAnimeFee.js'), 'utf8');
const EFFECT_CMD_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'effect.js'), 'utf8');
const ANIME_CMD_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'anime.js'), 'utf8');

function makeSock() {
    const sent = [];
    return {
        sent,
        sendMessage: async (chatId, content, opts) => {
            sent.push({ chatId, content, opts });
            return {};
        }
    };
}
const MSG = { key: { remoteJid: '123@test', id: 'msg1' } };
const CHAT = '123@test';

function textOf(call) {
    return (call && call.content && call.content.text) || '';
}

// ---------------- engine: ৩০ ইফেক্ট ----------------

test('M2 engine: exactly 30 effects, unique names + feeIds + aliases', () => {
    assert.equal(engine.EFFECTS.length, 30);
    const names = new Set(engine.EFFECTS.map((e) => e.name));
    assert.equal(names.size, 30);
    const feeIds = new Set(engine.EFFECTS.map((e) => e.feeId));
    assert.equal(feeIds.size, 30);
    for (const e of engine.EFFECTS) {
        assert.ok(e.name && e.feeId && e.label && e.descBn && e.transform, e.name);
        assert.ok(Array.isArray(e.aliases) && e.aliases.length > 0, e.name);
        assert.ok(engine.TRANSFORMS.includes(e.transform), `${e.name}: ${e.transform}`);
    }
});

test('M2 engine: getEffect by name, alias, number; unknown -> null', () => {
    assert.equal(engine.getEffect('luxurygold').name, 'luxurygold');
    assert.equal(engine.getEffect('gold').name, 'luxurygold');
    assert.equal(engine.getEffect('glitch').name, 'glitchtext');
    assert.equal(engine.getEffect('1917').name, '1917text');
    assert.equal(engine.getEffect('cartoon').name, 'cartoonstyle');
    assert.equal(engine.getEffect('1').name, 'glossysilver');
    assert.equal(engine.getEffect('30').name, 'cartoonstyle');
    assert.equal(engine.getEffect('7').name, 'luxurygold');
    assert.equal(engine.getEffect('0'), null);
    assert.equal(engine.getEffect('31'), null);
    assert.equal(engine.getEffect('nope'), null);
    assert.equal(engine.getEffect(''), null);
});

test('M2 engine: local transform changes ASCII, leaves Bengali untouched', () => {
    const r = engine.applyLocalEffect('luxurygold', 'Prime Monir');
    assert.equal(r.ok, true);
    assert.equal(r.kind, 'local');
    assert.notEqual(r.text, 'Prime Monir');
    assert.ok(r.text.includes('👑'));
    const bn = engine.applyLocalEffect('glowingtext', 'প্রাইম মনির 123');
    assert.equal(bn.ok, true);
    assert.ok(bn.text.includes('প্রাইম মনির'), 'Bengali must pass through unchanged');
    assert.ok(!bn.text.includes('123'), 'digits must be transformed');
});

test('M2 engine: every effect produces distinct non-empty output', () => {
    const outs = new Set();
    for (const e of engine.EFFECTS) {
        const r = engine.applyLocalEffect(e.name, 'Maya');
        assert.equal(r.ok, true, e.name);
        assert.ok(r.text.length > 0, e.name);
        outs.add(r.text);
    }
    // অন্তত ২৫টা আলাদা আউটপুট (কিছু transform ভাগ করা, frame-এ আলাদা হয়)
    assert.ok(outs.size >= 25, `only ${outs.size} distinct outputs`);
});

test('M2 engine: validation — no text / too long / unknown', () => {
    assert.deepEqual(engine.applyLocalEffect('luxurygold', '').error, 'no_text');
    assert.deepEqual(engine.applyLocalEffect('luxurygold', '   ').error, 'no_text');
    assert.deepEqual(engine.applyLocalEffect('luxurygold', 'x'.repeat(51)).error, 'too_long');
    assert.equal(engine.applyLocalEffect('luxurygold', 'x'.repeat(50)).ok, true);
    assert.deepEqual(engine.applyLocalEffect('nope', 'hi').error, 'unknown_effect');
});

test('M2 engine: listEffects shows all 30 names in Bengali', () => {
    const list = engine.listEffects('.');
    for (const e of engine.EFFECTS) assert.ok(list.includes(e.name), e.name);
    assert.ok(list.includes('.effect'));
    assert.ok(list.includes('৩০'));
});

test('M2 engine: no third-party keys / GiftedTech endpoints anywhere', () => {
    for (const [label, src] of [['engine', EFFECT_SRC], ['anime-lib', ANIME_LIB_SRC], ['effect-cmd', EFFECT_CMD_SRC]]) {
        assert.ok(!/giftedtech/i.test(src), `${label}: GiftedTech`);
        assert.ok(!/TOXIC_API/i.test(src), `${label}: TOXIC key`);
        assert.ok(!/api_key\s*=\s*['"][^'"]+['"]/i.test(src), `${label}: hardcoded key`);
    }
});

// ---------------- engine: HTTP backend ----------------

test('M2 engine: HTTP backend JSON image_url -> image kind', async () => {
    const fetchImpl = async () => ({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: true, result: { image_url: 'https://example.invalid/eff.jpg' } })
    });
    const r = await engine.applyEffect('luxurygold', 'Maya', {
        fetchImpl, config: { url: 'https://backend.example.invalid/effect', apiKey: null, timeoutMs: 5000 }
    });
    assert.equal(r.ok, true);
    assert.equal(r.kind, 'image');
    assert.equal(r.imageUrl, 'https://example.invalid/eff.jpg');
});

test('M2 engine: HTTP backend binary image -> buffer', async () => {
    const fetchImpl = async () => ({
        ok: true,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer
    });
    const r = await engine.applyEffect('glitchtext', 'Maya', {
        fetchImpl, config: { url: 'https://backend.example.invalid/effect', apiKey: null, timeoutMs: 5000 }
    });
    assert.equal(r.ok, true);
    assert.equal(r.kind, 'image');
    assert.ok(Buffer.isBuffer(r.buffer) && r.buffer.length === 4);
});

test('M2 engine: HTTP backend failure falls back to local', async () => {
    const fetchImpl = async () => { throw new Error('boom'); };
    const r = await engine.applyEffect('luxurygold', 'Maya', {
        fetchImpl, config: { url: 'https://backend.example.invalid/effect', apiKey: null, timeoutMs: 5000 }
    });
    assert.equal(r.ok, true);
    assert.equal(r.kind, 'local');
    assert.equal(r.backendFailed, true);
    assert.equal(r.backendConfigured, true);
});

test('M2 engine: no backend configured -> local, backendConfigured false', async () => {
    const r = await engine.applyEffect('luxurygold', 'Maya', { config: null });
    assert.equal(r.ok, true);
    assert.equal(r.kind, 'local');
    assert.equal(r.backendConfigured, false);
});

test('M2 engine: getHttpBackendConfig reads env only, rejects bad URLs', () => {
    assert.equal(engine.getHttpBackendConfig({}), null);
    assert.equal(engine.getHttpBackendConfig({ MAYA_EFFECT_BACKEND_URL: 'not a url' }), null);
    assert.equal(engine.getHttpBackendConfig({ MAYA_EFFECT_BACKEND_URL: 'ftp://x.invalid/e' }), null);
    const cfg = engine.getHttpBackendConfig({
        MAYA_EFFECT_BACKEND_URL: 'https://backend.example.invalid/effect',
        MAYA_EFFECT_API_KEY: 'k-123'
    });
    assert.equal(cfg.url, 'https://backend.example.invalid/effect');
    assert.equal(cfg.apiKey, 'k-123');
});

// ---------------- anime lib: ১২টি ----------------

test('M2 anime: exactly 12 names, oppai excluded, each has a provider', () => {
    assert.equal(animeFee.ANIME.length, 12);
    const names = animeFee.ANIME.map((a) => a.name);
    assert.deepEqual(names, ['blush', 'animehug', 'husbando', 'kitsune', 'maid', 'miko', 'neko', 'pat', 'shinobu', 'smug', 'uniform', 'waifu']);
    assert.ok(!names.includes('oppai'));
    assert.ok(!animeFee.isAnimeFeeName('oppai'));
    for (const a of animeFee.ANIME) {
        assert.ok(a.waifuPics || a.nekosBest, a.name);
        assert.ok(a.descBn, a.name);
    }
    assert.equal(animeFee.isAnimeFeeName('hug'), true); // FEE alias
    assert.equal(animeFee.getAnimeEntry('maid').waifuPics, 'waifu'); // FEE remap
});

test('M2 anime: fetchAnimeImage waifu.pics success', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
        seen.push(url);
        return { ok: true, json: async () => ({ url: 'https://cdn.waifu.pics/x.jpg' }) };
    };
    const r = await animeFee.fetchAnimeImage('waifu', { fetchImpl });
    assert.equal(r.url, 'https://cdn.waifu.pics/x.jpg');
    assert.equal(r.source, 'waifu.pics');
    assert.ok(seen[0].startsWith('https://api.waifu.pics/sfw/waifu'));
});

test('M2 anime: waifu.pics fails -> nekos.best fallback', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
        seen.push(url);
        if (url.includes('waifu.pics')) return { ok: false, status: 500, json: async () => ({}) };
        return { ok: true, json: async () => ({ results: [{ url: 'https://cdn.nekos.best/y.png' }] }) };
    };
    const r = await animeFee.fetchAnimeImage('neko', { fetchImpl });
    assert.equal(r.url, 'https://cdn.nekos.best/y.png');
    assert.equal(r.source, 'nekos.best');
    assert.equal(seen.length, 2);
});

test('M2 anime: both providers fail -> throws', async () => {
    const fetchImpl = async () => { throw new Error('down'); };
    await assert.rejects(() => animeFee.fetchAnimeImage('waifu', { fetchImpl }), /anime_fetch_failed/);
    await assert.rejects(() => animeFee.fetchAnimeImage('nope', { fetchImpl }), /unknown_anime/);
});

test('M2 anime: listAnime shows all 12 names', () => {
    const list = animeFee.listAnime('.');
    for (const a of animeFee.ANIME) assert.ok(list.includes(a.name), a.name);
    assert.ok(list.includes('.anime'));
    assert.ok(!list.includes('oppai'));
});

test('M2 anime: handleAnimeFee list / image / unknown / unreachable', async () => {
    const sock = makeSock();
    assert.equal(await animeFee.handleAnimeFee(sock, CHAT, MSG, 'list'), true);
    assert.ok(textOf(sock.sent[0]).includes('waifu'));
    assert.ok(textOf(sock.sent[0]).includes('১২'));

    const okFetch = async () => ({ ok: true, json: async () => ({ url: 'https://cdn.waifu.pics/w.jpg' }) });
    sock.sent.length = 0;
    assert.equal(await animeFee.handleAnimeFee(sock, CHAT, MSG, 'waifu', { fetchImpl: okFetch }), true);
    const imgCall = sock.sent.find((c) => c.content.image);
    assert.ok(imgCall, 'image must be sent');
    assert.equal(imgCall.content.image.url, 'https://cdn.waifu.pics/w.jpg');

    assert.equal(await animeFee.handleAnimeFee(sock, CHAT, MSG, 'quote'), false);

    const badFetch = async () => { throw new Error('down'); };
    sock.sent.length = 0;
    assert.equal(await animeFee.handleAnimeFee(sock, CHAT, MSG, 'neko', { fetchImpl: badFetch }), true);
    assert.ok(textOf(sock.sent[sock.sent.length - 1]).includes('আনা যায়নি'), 'Bengali error expected');
});

// ---------------- .effect wrapper ----------------

test('M2 effect command: module shape + list + by-name + by-number', async () => {
    assert.equal(typeof effectCommand, 'function');
    assert.equal(typeof effectCommand.effectCommand, 'function');

    const sock = makeSock();
    await effectCommand(sock, CHAT, MSG, 'list');
    assert.ok(textOf(sock.sent[0]).includes('luxurygold'));
    assert.ok(textOf(sock.sent[0]).includes('৩০'));

    sock.sent.length = 0;
    await effectCommand(sock, CHAT, MSG, 'luxurygold Prime Monir');
    assert.ok(textOf(sock.sent[0]).includes('Luxury Gold'));
    assert.ok(!textOf(sock.sent[0]).includes('Prime Monir'), 'styled text must differ from input');

    sock.sent.length = 0;
    await effectCommand(sock, CHAT, MSG, ['7', 'Prime']);
    assert.ok(textOf(sock.sent[0]).includes('Luxury Gold'));
});

test('M2 effect command: usage / unknown / no-text / too-long (Bengali)', async () => {
    const sock = makeSock();
    await effectCommand(sock, CHAT, MSG, '');
    assert.ok(textOf(sock.sent[0]).includes('.effect'));

    sock.sent.length = 0;
    await effectCommand(sock, CHAT, MSG, 'nope hello');
    assert.ok(textOf(sock.sent[0]).includes('কোনো ইফেক্ট নেই'));

    sock.sent.length = 0;
    await effectCommand(sock, CHAT, MSG, 'luxurygold');
    assert.ok(textOf(sock.sent[0]).includes('লেখা দাও'));

    sock.sent.length = 0;
    await effectCommand(sock, CHAT, MSG, `luxurygold ${'x'.repeat(51)}`);
    assert.ok(textOf(sock.sent[0]).includes('৫০') || textOf(sock.sent[0]).includes('50'));
});

test('M2 effect command: HTTP image backend -> image sent', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: true, result: { image_url: 'https://example.invalid/e.jpg' } })
    });
    const origUrl = process.env.MAYA_EFFECT_BACKEND_URL;
    process.env.MAYA_EFFECT_BACKEND_URL = 'https://backend.example.invalid/effect';
    try {
        const sock = makeSock();
        await effectCommand(sock, CHAT, MSG, 'luxurygold Maya');
        const imgCall = sock.sent.find((c) => c.content.image);
        assert.ok(imgCall, 'image must be sent when backend returns one');
        assert.equal(imgCall.content.image.url, 'https://example.invalid/e.jpg');
    } finally {
        globalThis.fetch = origFetch;
        if (origUrl === undefined) delete process.env.MAYA_EFFECT_BACKEND_URL;
        else process.env.MAYA_EFFECT_BACKEND_URL = origUrl;
    }
});

// ---------------- commands/anime.js delegation (source-level) ----------------

test('M2 anime command: FEE delegation present, legacy animu preserved', () => {
    assert.ok(ANIME_CMD_SRC.includes("require('../lib/mayaAnimeFee')"), 'must require mayaAnimeFee');
    assert.ok(ANIME_CMD_SRC.includes('handleAnimeFee'), 'must delegate to handleAnimeFee');
    assert.ok(ANIME_CMD_SRC.includes('isAnimeFeeName'), 'must gate on FEE names');
    assert.ok(ANIME_CMD_SRC.includes('module.exports = { animeCommand }'), 'legacy export kept');
    assert.ok(ANIME_CMD_SRC.includes('SUPPORTED_TYPES'), 'legacy animu types kept');
    assert.ok(ANIME_CMD_SRC.includes("'hug'"), 'legacy hug kept');
    assert.ok(ANIME_CMD_SRC.includes("'quote'"), 'legacy quote kept');
    assert.ok(!/giftedtech|TOXIC_API/i.test(ANIME_CMD_SRC), 'no GiftedTech in anime command');
});
