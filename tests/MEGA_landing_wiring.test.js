'use strict';
/**
 * মেগা-ল্যান্ডিং — ওয়্যারিং টেস্ট (M5/M6/M7 হুক + ডায়নামিক .help)।
 *
 * কভার: রেজিস্ট্রি FALLBACK_META-এ M5-এর ৫ কী; autodl/antivirtex
 * এক্সপোর্ট; webhook metadata-only + emit (postFn স্টাব) + emitForTenant
 * never-throws; main.js/index.js/mayaCore.js/chatbot.js-এ হুকের
 * উপস্থিতি (সোর্স-অ্যাসারশন, D5-3 প্যাটার্নে); handoff রাউন্ড-ট্রিপ;
 * ডায়নামিক .help (রেজিস্ট্রি সেকশন + সার্চ + গণনা)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('রেজিস্ট্রি FALLBACK_META: M5-এর ৫ কী (label/lid/presence/trigger/webhook) — smart', () => {
    const reg = require('../lib/mayaCommandRegistry');
    for (const k of ['label', 'lid', 'presence', 'trigger', 'webhook']) {
        const e = reg.FALLBACK_META[k];
        assert.ok(e, k + ' FALLBACK_META-এ নেই');
        assert.equal(e.category, 'smart', k);
        assert.ok(e.descBengali, k + ' descBengali নেই');
    }
});

test('autodl/antivirtex: হুকের জন্য এক্সপোর্ট আছে', () => {
    const autodl = require('../commands/autodl');
    assert.equal(typeof autodl.detectDownloadLinks, 'function');
    assert.equal(typeof autodl.getToggle, 'function');
    assert.equal(typeof autodl.setToggle, 'function');
    const links = autodl.detectDownloadLinks('দেখো https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.ok(Array.isArray(links) && links.length >= 1, 'YouTube লিংক ধরা যায়নি');
    const antivirtex = require('../commands/antivirtex');
    assert.equal(typeof antivirtex.analyzeVirtex, 'function');
    assert.equal(typeof antivirtex.getToggle, 'function');
    assert.equal(typeof antivirtex.setToggle, 'function');
    const vx = antivirtex.analyzeVirtex('সাধারণ মেসেজ, কিছুই নেই');
    assert.equal(vx.isVirtex, false);
});

test('webhook: message.received payload metadata-only; emit strip করে; emitForTenant কখনো throw নয়', async () => {
    const wh = require('../lib/mayaWebhook');
    const p = wh.buildMessageReceivedPayload({ chatId: 'c@g.us', sender: 's', messageId: 'm1', timestamp: 123 });
    assert.deepEqual(Object.keys(p).sort(), ['chatId', 'messageId', 'sender', 'timestamp']);
    const stripped = wh.sanitizePayload('message.received', { chatId: 'c', text: 'গোপন কথা', sender: 's' }, {});
    assert.equal(stripped.text, undefined);
    assert.equal(stripped.chatId, 'c');
    assert.equal(wh.sanitizePayload('message.received', { text: 'x' }, { includeMessageText: true }).text, 'x');

    // tmp স্টোর + postFn স্টাব: endpoint ছাড়া disabled; endpoint যোগ করলে deliver।
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-wh-'));
    const baseDir = path.join(dir, 'tenants', 'root');
    fs.mkdirSync(baseDir, { recursive: true });
    const store = wh.createWebhookStore({ tenantId: 'root', baseDir });
    const dis = await wh.emit(store, 'message.received', p);
    assert.equal(dis.skipped, 'disabled');
    store.setEnabled(true);
    store.addEndpoint('https://example.com/hook', ['message.received'], 'test-secret-123');
    let posted = null;
    const ok = await wh.emit(store, 'message.received', p, {
        postFn: async (url, body) => { posted = { url, body }; return { ok: true, status: 200 }; }
    });
    assert.equal(ok.delivered, 1);
    assert.equal(posted.url, 'https://example.com/hook');
    assert.equal(JSON.parse(posted.body).text, undefined, 'পোস্ট করা বডিতে text থাকবে না');

    // emitForTenant: sock null হলেও throw নয়, delivered 0।
    const r = await wh.emitForTenant(null, 'message.received', p);
    assert.equal(r.delivered, 0);
    assert.ok(typeof r.skipped === 'string');
});

test('main.js হুক: অ্যালিয়াস + সেকশন-৫ + সেকশন-৮বি + হ্যান্ডঅফ গার্ড + টিকার', () => {
    const src = readSrc('main.js');
    assert.match(src, /'\.ff': '\.freefire'/);
    assert.match(src, /base === '\.pani'/);
    assert.match(src, /mayaLogger/);
    assert.match(src, /logMessage/);
    assert.match(src, /shouldReactToOwnerMessage/);
    assert.match(src, /detectDownloadLinks/);
    assert.match(src, /analyzeVirtex/);
    assert.match(src, /findTrigger/);
    assert.match(src, /handleRiseMessage/);
    assert.match(src, /emitForTenant.*message\.received/);
    assert.match(src, /isHandoffPaused/);
    assert.match(src, /recordForwarded/);
    assert.match(src, /dueCallbacks/);
    assert.match(src, /runDreamPass/);
    assert.match(src, /sendPresenceUpdate/);
    assert.match(src, /createLidMap/);
});

test('index.js হুক: session.status + message.edited webhook emit', () => {
    const src = readSrc('index.js');
    assert.match(src, /emitForTenant.*session\.status/);
    assert.match(src, /emitForTenant.*message\.edited/);
});

test('mayaCore.js: প্রোভাইডার অবজার্ভার generateWithFailover-এ রেকর্ড হয় + এক্সপোর্ট আছে', () => {
    const src = readSrc('lib/mayaCore.js');
    assert.match(src, /_recordProviderAttempt\(item\.family/);
    assert.match(src, /_recordProviderAttempt\('backup'/);
    assert.match(src, /getFallbackObserverStats/);
    const core = require('../lib/mayaCore');
    assert.equal(typeof core.getFallbackObserverStats, 'function');
    const stats = core.getFallbackObserverStats();
    for (const name of ['gemini', 'groq', 'openrouter', 'backup']) {
        assert.ok(stats[name], name + ' স্ট্যাটস নেই');
        assert.equal(stats[name].attempts, 0, name + ' attempts ০ নয়');
    }
});

test('chatbot.js: স্কিল + ক্যারেক্টার ইনজেকশন + পারসোনা রিরাইট হুক', () => {
    const src = readSrc('commands/chatbot.js');
    assert.match(src, /getActiveSkill/);
    assert.match(src, /getCharacterPromptSuffix/);
    assert.match(src, /isRewriteEnabled/);
    assert.match(src, /rewriteReply/);
    assert.match(src, /human pause/);
    assert.match(src, /resumeHandoff/);
});

test('handoff রাউন্ড-ট্রিপ: pause → forwarded জমা → resume (গণনাসহ)', async () => {
    const handoff = require('../lib/mayaHandoff');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-ho-'));
    const opts = { dataDir: dir };
    const chatId = '120363000000000000@g.us';
    assert.equal(handoff.isHandoffPaused(chatId, opts), false);
    const started = await handoff.startHandoff(chatId, { reason: 'test', by: 'owner', ...opts });
    assert.equal(started.ok, true);
    assert.equal(handoff.isHandoffPaused(chatId, opts), true);
    const rec = await handoff.recordForwarded(chatId, { from: 'u', text: 'হ্যালো', ts: Date.now() }, opts);
    assert.equal(rec.ok, true);
    const resumed = await handoff.resumeHandoff(chatId, { by: 'owner', ...opts });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.wasPaused, true);
    assert.equal(resumed.forwardedCount, 1);
    assert.equal(handoff.isHandoffPaused(chatId, opts), false);
    const again = await handoff.resumeHandoff(chatId, { by: 'owner', ...opts });
    assert.equal(again.ok, false);
});

test('ডায়নামিক .help: রেজিস্ট্রি এন্ট্রি ২০০+; সার্চে রেজিস্ট্রি-কমান্ড মেলে; গণনা লাইভ ৩০১', () => {
    const help = require('../commands/help');
    const dyn = help.getDynamicRegistryEntries();
    assert.ok(dyn.length > 200, 'ডায়নামিক এন্ট্রি খুব কম: ' + dyn.length);
    // লাইভ+দৃশ্যমান ৩১১ (৩২৩ ফাইলের মধ্যে ১২টি রেজিস্ট্রি-তালিকার বাইরে —
    // ৩টি মৃত (groupmanage/topmembers/viewOnceVault) + hidden/শ্যাডো
    // (rewards, .xh/.xn/.xadd/.xdel/.xlist, unlock/vconvert, dl/song);
    // AINCRAD APEX payload 94: +10 ফাইল, ১০টিই non-hidden → ৩০১ + ১০ = ৩১১)।
    assert.equal(help.getTotalCommandCount(), 311);
    const hits = help.searchInlineCommands('hisab');
    assert.ok(hits.some((h) => String(h.cmd || '').startsWith('hisab')), 'hisab সার্চে মেলেনি: ' + JSON.stringify(hits));
    const hits2 = help.searchInlineCommands('daak');
    assert.ok(hits2.some((h) => String(h.cmd || '').startsWith('daak')), 'daak সার্চে মেলেনি');
});

test('লেজি-লোড re-verify: ২১ ভারী ফাইলে top-level axios/cheerio/form-data require নেই', () => {
    // LAZY-LOAD-NOTE.md: ২১টি M3a/M3b ফাইলের top-level heavy require
    // ফাংশনের ভেতরে সরানো হয়েছে (বুটে +২২MB বাঁচে)। মার্জ করা ট্রিতেও
    // একই অবস্থা থাকতে হবে — কলাম-০-তে heavy require থাকলে ফেইল।
    const heavy = ['advice', 'catfact', 'technews', 'country', 'fetch', 'tempmail',
        'tempinbox', 'google', 'wiki', 'npm', 'movie', 'wallpaper', 'stickersearch',
        'bratvid', 'inspectweb', 'npminfo', 'shorten', 'stt', 'apk', 'gitclone', 'image'];
    for (const name of heavy) {
        const src = readSrc(`commands/${name}.js`);
        assert.doesNotMatch(src, /^const \w+ = require\('(axios|cheerio|form-data)'\)/m, name + ': top-level heavy require আছে');
    }
    // Spot-check: lazy require ফাংশনের ভেতরে (ইন্ডেন্ট করা) এখনো আছে।
    assert.match(readSrc('commands/advice.js'), /^\s+const axios = require\('axios'\)/m);
    assert.match(readSrc('commands/google.js'), /^\s+const cheerio = require\('cheerio'\)/m);
});
