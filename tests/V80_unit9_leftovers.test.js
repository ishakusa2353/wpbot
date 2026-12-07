'use strict';
// v8.0 U9 — U5 leftovers: .getsession cta_copy button, footer sweep,
// mlbb APK alias.
//
// 1. getsession copy button (D5): the ~1 KB SESSION_ID cannot ride the
//    default 180-char copy_code cap. normalizeNativeButtons takes a
//    per-button copyCodeMaxLen (hard ceiling 1500); the button carries
//    the FULL value — never a truncated one. The card is attempted only
//    where the sock can relay; any failure falls back to the plain-text
//    reply (today's exact format), so the value is always delivered.
// 2. Footer sweep: 81 runtime 'Powered by PRIME MONIR' lines (measured
//    at base 5936f45a, commands/ + lib/, comment lines excluded — the
//    audit's count; a naive grep -v filter undercounts by 1 because the
//    add.js line carries a chat.whatsapp.com URL) are all replaced by
//    the brandFooter constant; only header comments remain.
// 3. mlbb alias: 'mlbb' / 'mobile legends' / 'mobilelegends' resolve
//    to com.mobile.legends; 'free fire' still resolves.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('zlib');

const buttonEngine = require('../lib/buttonEngine');
const apkSources = require('../lib/media/apkSources');
const getsession = require('../commands/getsession');

const ROOT_JID = '8801869332798@s.whatsapp.net';
const ROOT_LID = '214401160331317@lid';

const VALID_CREDS = {
    registered: true,
    me: { id: ROOT_JID },
    noiseKey: { private: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', public: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
    signedIdentityKey: { private: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', public: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }
};

function makeSock({ relay = false } = {}) {
    const sent = [];
    const sock = {
        sent,
        user: { id: ROOT_JID, lid: ROOT_LID },
        sendMessage: async (jid, content) => {
            sent.push({ jid, text: content?.text, caption: content?.caption });
            return { key: { id: 'sent1' } };
        }
    };
    if (relay) sock.relayMessage = async () => ({ key: { id: 'relay1' } });
    return sock;
}

function makeMessage({ remoteJid, participant, fromMe = false } = {}) {
    return {
        key: { remoteJid, participant, id: 'msg1', fromMe },
        message: { conversation: '.getsession' }
    };
}

async function withTempCwd(files, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u9-getsession-'));
    for (const [rel, content] of Object.entries(files)) {
        const p = path.join(dir, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
    }
    const prev = process.cwd();
    process.chdir(dir);
    try {
        return await fn(dir);
    } finally {
        process.chdir(prev);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

// --- 1. copy_code cap -------------------------------------------------------

test('U9/1: cta_copy default cap is still 180 (pairing codes unchanged)', () => {
    const value = 'x'.repeat(500);
    const out = buttonEngine.normalizeNativeButtons(
        [{ text: 'copy', id: 'c1', type: 'cta_copy', copyCode: value }], null);
    assert.equal(out.length, 1);
    assert.equal(JSON.parse(out[0].buttonParamsJson).copy_code.length, 180);
});

test('U9/2: copyCodeMaxLen 1500 carries a ~1 KB session value intact', () => {
    const value = 'y'.repeat(1100);
    const out = buttonEngine.normalizeNativeButtons(
        [{ text: 'copy', id: 'c2', type: 'cta_copy', copyCode: value, copyCodeMaxLen: 1500 }], null);
    assert.equal(JSON.parse(out[0].buttonParamsJson).copy_code, value);
    assert.equal(JSON.parse(out[0].buttonParamsJson).copy_code.length, 1100);
});

test('U9/3: copyCodeMaxLen above the ceiling slices at 1500, never more', () => {
    const value = 'z'.repeat(2000);
    const out = buttonEngine.normalizeNativeButtons(
        [{ text: 'copy', id: 'c3', type: 'cta_copy', copyCode: value, copyCodeMaxLen: 5000 }], null);
    assert.equal(JSON.parse(out[0].buttonParamsJson).copy_code.length, 1500);
});

// --- 1b. getsession card attempt + degrade ----------------------------------

test('U9/4: relay-capable sock → interactive card with full-value copy button, no plain text', async () => {
    const credsBytes = Buffer.from(JSON.stringify(VALID_CREDS), 'utf8');
    await withTempCwd({ 'session/creds.json': credsBytes }, async () => {
        const sock = makeSock({ relay: true });
        const calls = [];
        const orig = buttonEngine.sendInteractiveCard;
        buttonEngine.sendInteractiveCard = async (s, jid, opts) => {
            calls.push({ s, jid, opts });
            return { key: { id: 'card1' } };
        };
        try {
            await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        } finally {
            buttonEngine.sendInteractiveCard = orig;
        }
        assert.equal(calls.length, 1, 'card attempted once');
        assert.equal(sock.sent.length, 0, 'no plain-text fallback on card success');
        const btn = calls[0].opts.buttons[0];
        assert.equal(btn.type, 'cta_copy');
        assert.equal(btn.copyCodeMaxLen, 1500);
        const value = zlib.gzipSync(credsBytes).toString('base64');
        assert.equal(btn.copyCode, value, 'button copies the FULL session value');
        assert.ok(calls[0].opts.body.includes(value), 'body carries the value');
        assert.ok(calls[0].opts.body.indexOf(value) >= 60,
            'value starts past the 60-char outgoing-payload marker (B0)');
    });
});

test('U9/5: card returns null → plain-text fallback, exactly one send, value intact', async () => {
    const credsBytes = Buffer.from(JSON.stringify(VALID_CREDS), 'utf8');
    await withTempCwd({ 'session/creds.json': credsBytes }, async () => {
        const sock = makeSock({ relay: true });
        const orig = buttonEngine.sendInteractiveCard;
        buttonEngine.sendInteractiveCard = async () => null;
        try {
            await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        } finally {
            buttonEngine.sendInteractiveCard = orig;
        }
        assert.equal(sock.sent.length, 1);
        const text = sock.sent[0].text;
        const value = text.split('\n')[text.split('\n').length - 1].trim();
        assert.ok(value.length > 100, 'fallback value looks like a gzip+base64 blob');
        assert.ok(zlib.gunzipSync(Buffer.from(value, 'base64')).equals(credsBytes),
            'fallback value round-trips to creds.json bytes');
    });
});

test('U9/6: sock without relayMessage → plain text directly, card never attempted', async () => {
    const credsBytes = Buffer.from(JSON.stringify(VALID_CREDS), 'utf8');
    await withTempCwd({ 'session/creds.json': credsBytes }, async () => {
        const sock = makeSock({ relay: false });
        const orig = buttonEngine.sendInteractiveCard;
        let attempted = 0;
        buttonEngine.sendInteractiveCard = async (...a) => { attempted += 1; return { key: { id: 'x' } }; };
        try {
            await getsession(sock, ROOT_JID, makeMessage({ remoteJid: ROOT_JID }));
        } finally {
            buttonEngine.sendInteractiveCard = orig;
        }
        assert.equal(attempted, 0, 'card must not be attempted without relayMessage');
        assert.equal(sock.sent.length, 1);
        assert.ok(sock.sent[0].text.split('\n').length >= 2);
    });
});

// --- 2. footer sweep ---------------------------------------------------------

const APP_ROOT = path.join(__dirname, '..');

function runtimeFooterLines() {
    // Mirrors the build-time count: commands/ + lib/, .js only, lines
    // whose trimmed text starts with // or * are header comments.
    const hits = [];
    for (const dir of ['commands', 'lib']) {
        const base = path.join(APP_ROOT, dir);
        for (const f of fs.readdirSync(base, { recursive: true })) {
            if (!String(f).endsWith('.js')) continue;
            const rel = path.join(dir, String(f));
            const lines = fs.readFileSync(path.join(APP_ROOT, rel), 'utf8').split('\n');
            lines.forEach((ln, i) => {
                if (!ln.includes('Powered by PRIME MONIR')) return;
                const t = ln.trim();
                if (t.startsWith('//') || t.startsWith('*')) return;
                hits.push(`${rel}:${i + 1}`);
            });
        }
    }
    return hits;
}

test('U9/7: five FOOTER constants + MENU_FOOTER consume brandFooter', () => {
    for (const rel of ['commands/dream.js', 'commands/kb.js', 'commands/model.js',
        'commands/pairing.js', 'commands/skill.js']) {
        const src = fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
        assert.ok(src.includes("require('../lib/ui/brandFooter')"), `${rel}: brandFooter import`);
        assert.ok(src.includes("const FOOTER = '\\n' + BRAND_FOOTER_TEXT;"), `${rel}: FOOTER from constant`);
    }
    const helpSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'help.js'), 'utf8');
    assert.ok(helpSrc.includes("require('../lib/ui/brandFooter')"), 'help.js: brandFooter import');
    assert.ok(helpSrc.includes('const MENU_FOOTER = BRAND_FOOTER;'), 'help.js: MENU_FOOTER from constant');
});

test('U9/8: zero runtime old-footer lines remain in commands/ + lib/', () => {
    const hits = runtimeFooterLines();
    assert.deepEqual(hits, [], `runtime old-footer lines left: ${hits.join(', ')}`);
});

test('U9/9: every file referencing BRAND_FOOTER_TEXT imports brandFooter', () => {
    const missing = [];
    for (const dir of ['commands', 'lib']) {
        const base = path.join(APP_ROOT, dir);
        for (const f of fs.readdirSync(base, { recursive: true })) {
            if (!String(f).endsWith('.js')) continue;
            const rel = path.join(dir, String(f));
            const src = fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
            // Any require form counts ('../lib/ui/brandFooter' from
            // commands/, './brandFooter' from lib/ui/, './ui/brandFooter'
            // from lib/); brandFooter.js itself defines the constant.
            if (rel === path.join('lib', 'ui', 'brandFooter.js')) continue;
            if (src.includes('BRAND_FOOTER_TEXT') && !src.includes('brandFooter')) {
                missing.push(rel);
            }
        }
    }
    assert.deepEqual(missing, [], `files using the constant without the import: ${missing.join(', ')}`);
});

// --- 3. mlbb alias -----------------------------------------------------------

test('U9/10: mlbb + variants resolve to com.mobile.legends', () => {
    for (const q of ['mlbb', 'MLBB', 'mobile legends', 'mobilelegends', 'Mobile-Legends']) {
        const e = apkSources.curatedFor(q);
        assert.ok(e, `${q} must resolve`);
        assert.equal(e.package, 'com.mobile.legends', `${q} package`);
        assert.equal(e.name, 'Mobile Legends: Bang Bang', `${q} name`);
        assert.ok(apkSources.apkpurePageUrl(e).startsWith('https://apkpure.com/mobile-legends-bang-bang/'), `${q} apkpure page`);
        // v8.0 U16 A3.2 — Uptodown ল্যাডার থেকে বাদ: uptodownPageUrl
        // আর নেই (সব পাথ 410/400 — কোনো ডাইরেক্ট URL কোনোদিন মেলেনি)।
        assert.equal(typeof apkSources.uptodownPageUrl, 'undefined', 'uptodownPageUrl removed');
    }
});

test('U9/11: free fire still resolves; unknown query is still null', () => {
    const ff = apkSources.curatedFor('free fire');
    assert.ok(ff);
    assert.equal(ff.package, 'com.dts.freefireth');
    assert.equal(apkSources.curatedFor('not a real app name'), null);
});
