// Screenshot Fix Round — Issue C: numbered menu + reply-to-run.
// Rendering (both branches share token `*01*`, no trailing dot) + routing
// (menu-map resolve, marker-text fallback, tier gate) + security cases.
// node:test, run with node_modules: `CI=true node --test tests/menu-number-reply.test.js`
// NOTE: the main.js §8 hook itself (handoff-guard placement, execMod call
// shape) is verified by placement, not unit-tested — main.js is not
// loaded in tests. The hook sits AFTER the handoff guard's early return,
// so a number-reply in a handoff-paused chat never reaches it.
// v5.0 — zero-backtick format: the number token is the bold badge `*NN*`
// (no backticks anywhere); Bengali digits (১০৮) resolve; the quoted-from-bot
// check compares JIDs normalized (device suffix / @lid); an expired map
// entry falls through to the quoted-text fallback instead of null.
'use strict';

const assert = require('node:assert');
const test = require('node:test');

const buttonEngine = require('../lib/buttonEngine');
const help = require('../commands/help');
const menuNumberMapStore = require('../lib/menuNumberMapStore');

// v5.0 — point the persistent menu map at a scratch file so the suite
// never writes into the repo's data/ directory (each test file runs in
// its own process, so the pid-scoped path is unique per file).
const path = require('node:path');
const os = require('node:os');
const STORE_TMP = path.join(os.tmpdir(), 'v5-menu-number-reply-' + process.pid + '.json');
help.setMenuMapStorePathForTests(STORE_TMP);
help.resetMenuMapForTests();

const BOT_JID = '8801869332798@s.whatsapp.net';
const OTHER_JID = '8801000000000@s.whatsapp.net';

// --- rendering ---------------------------------------------------------------

test('C/render: both branches share token `*01*` (no trailing dot), sequential 01..N', () => {
    const sec = buttonEngine.buildCommandSection('TEST', [
        'ping',
        { cmd: 'alive', desc: 'বট লাইভ স্ট্যাটাস' },
        'owner',
        { cmd: 'menu', desc: 'কমান্ড মেনু দেখো' }
    ], 1, '.');
    const lines = sec.text.split('\n');
    assert.ok(lines[1].includes('*01* .ping'), 'string branch token 01: ' + lines[1]);
    assert.ok(lines[2].includes('*02*') && lines[2].includes('.alive'), 'object branch token 02: ' + lines[2]);
    assert.ok(lines[3].includes('*03* .owner'), 'string branch token 03: ' + lines[3]);
    assert.ok(lines[4].includes('*04*') && lines[4].includes('.menu'), 'object branch token 04: ' + lines[4]);
    assert.ok(!sec.text.includes('*01.*'), 'no trailing dot on the token');
    assert.ok(!sec.text.includes('`'), 'v5.0 zero-backtick: no backticks in menu rows');
    assert.deepEqual(sec.numbered, [
        { n: 1, cmd: 'ping' },
        { n: 2, cmd: 'alive' },
        { n: 3, cmd: 'owner' },
        { n: 4, cmd: 'menu' }
    ]);
    assert.equal(sec.nextIndex, 5);
});

test('C/render: 100+ rows use 3 digits, numbers stay sequential', () => {
    const items = Array.from({ length: 105 }, (_, i) => ({ cmd: 'cmd' + (i + 1), desc: 'বিবরণ' }));
    const sec = buttonEngine.buildCommandSection('BIG', items, 1, '.');
    assert.equal(sec.nextIndex, 106);
    assert.equal(sec.numbered.length, 105);
    assert.equal(sec.numbered[99].n, 100);
    assert.ok(sec.text.includes('*100*'), '100 renders as 3-digit token');
    assert.ok(sec.text.includes('*105*'), '105 renders as 3-digit token');
    assert.ok(!sec.text.includes('`'), 'v5.0 zero-backtick');
    for (let i = 0; i < sec.numbered.length; i++) assert.equal(sec.numbered[i].n, i + 1);
});

test('C/render: null-skipped items do NOT eat numbers', () => {
    const sec = buttonEngine.buildCommandSection('TEST', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' },
        null,
        undefined,
        { cmd: 'alive', desc: 'বট লাইভ স্ট্যাটাস' },
        null,
        { cmd: 'owner', desc: 'ওনারের পরিচয় দেখো' }
    ], 1, '.');
    assert.deepEqual(sec.numbered.map((r) => r.n), [1, 2, 3]);
    assert.equal(sec.nextIndex, 4);
});

test('C/render: nextIndex chains across sections (full-index shape)', () => {
    const a = buttonEngine.buildCommandSection('A', [{ cmd: 'ping', desc: 'x' }, { cmd: 'alive', desc: 'y' }], 1, '.');
    const b = buttonEngine.buildCommandSection('B', [{ cmd: 'owner', desc: 'z' }], a.nextIndex, '.');
    assert.equal(a.nextIndex, 3);
    assert.deepEqual(b.numbered, [{ n: 3, cmd: 'owner' }]);
    assert.equal(b.nextIndex, 4);
});

test('C/render: static rows map to the FIRST token (args dropped)', () => {
    const sec = buttonEngine.buildCommandSection('TEST', [
        { cmd: 'm / a / p / o / set', desc: 'মেনু • অ্যালাইভ • পিং' },
        { cmd: 'dl <যেকোনো লিংক>', desc: 'ইউনিভার্সাল ডাউনলোডার' },
        { cmd: 'kick / ban / unban', desc: 'মেম্বার রিমুভ ও ব্যান' }
    ], 1, '.');
    assert.deepEqual(sec.numbered, [
        { n: 1, cmd: 'm' },
        { n: 2, cmd: 'dl' },
        { n: 3, cmd: 'kick' }
    ]);
});

// --- number-reply text -------------------------------------------------------

test('C/text: isMenuNumberReplyText — ASCII + Bengali digits, bare, 1-3 digits', () => {
    const yes = ['1', '12', '123', ' 7 ', '01', '১২', '১০৮', ' ১২ '];
    const no = ['12abc', '1.5', '', ' ', '1234', '১২৩৪', '1 2', '+12', '-5', 'one'];
    for (const t of yes) assert.equal(help.isMenuNumberReplyText(t), true, JSON.stringify(t));
    for (const t of no) assert.equal(help.isMenuNumberReplyText(t), false, JSON.stringify(t));
});

// --- menu-map routing ----------------------------------------------------------

function registerTwelve() {
    help.resetMenuMapForTests();
    const numbered = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, cmd: 'cmd' + (i + 1) }));
    assert.equal(help.registerMenuMessage('menu-msg-1', 'chat@g.us', numbered), true);
    return numbered;
}

test('C/route: 12 mapped commands resolve by stanzaId', () => {
    registerTwelve();
    for (let n = 1; n <= 12; n++) {
        const r = help.resolveMenuNumberReply({ stanzaId: 'menu-msg-1', quotedMessage: null, number: n });
        assert.deepEqual(r, { trigger: 'cmd' + n, total: 12, via: 'map' }, 'n=' + n);
    }
});

test('C/route: 999 -> one-line hint data (outOfRange, no exec)', () => {
    registerTwelve();
    const r = help.resolveMenuNumberReply({ stanzaId: 'menu-msg-1', quotedMessage: null, number: 999 });
    assert.deepEqual(r, { outOfRange: true, total: 12 });
});

test('C/route: old menu resolves against its OWN map (two menus coexist)', () => {
    help.resetMenuMapForTests();
    help.registerMenuMessage('menu-old', 'chat@g.us', [{ n: 1, cmd: 'ping' }, { n: 2, cmd: 'alive' }]);
    help.registerMenuMessage('menu-new', 'chat@g.us', [{ n: 1, cmd: 'owner' }, { n: 2, cmd: 'menu' }]);
    assert.equal(help.resolveMenuNumberReply({ stanzaId: 'menu-old', quotedMessage: null, number: 1 }).trigger, 'ping');
    assert.equal(help.resolveMenuNumberReply({ stanzaId: 'menu-new', quotedMessage: null, number: 1 }).trigger, 'owner');
});

test('C/route: expired map + NO quoted text -> null (fall through, no exec)', () => {
    registerTwelve();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'menu-msg-1', quotedMessage: null, number: 1,
        now: Date.now() + help.MENU_MAP_TTL_MS + 1000
    });
    assert.equal(r, null);
});

test('C/route: expired map + quoted menu text -> falls back to quoted text (B3, not null)', () => {
    registerTwelve();
    const body = quotedMenuBody();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'menu-msg-1', number: 2,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: BOT_JID,
        now: Date.now() + help.MENU_MAP_TTL_MS + 1000
    });
    assert.deepEqual(r, { trigger: 'alive', total: 3, via: 'quoted-text' });
});

test('C/route: Bengali ১০৮ resolves (gate accepts it; number arrives normalized)', () => {
    assert.equal(help.isMenuNumberReplyText('১০৮'), true, '১০৮ is a number-reply');
    // main.js §8 normalizes ১০৮ -> '108' via toEnglishDigits before Number();
    // the resolver itself takes the normalized number.
    registerTwelve();
    const r = help.resolveMenuNumberReply({ stanzaId: 'menu-msg-1', quotedMessage: null, number: 12 });
    assert.deepEqual(r, { trigger: 'cmd12', total: 12, via: 'map' });
});

test('C/route: unknown stanzaId + no menu marker -> null', () => {
    registerTwelve();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'someone-elses-msg', number: 1,
        quotedMessage: { conversation: 'হাই, কেমন আছো?' },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.equal(r, null);
});

test('C/route: bare number WITHOUT a quote -> null (hook requires quotedMessage + stanzaId)', () => {
    registerTwelve();
    // resolveMenuNumberReply with no stanzaId and no quoted message:
    // the map cannot match and the marker path has no text.
    const r = help.resolveMenuNumberReply({ stanzaId: null, quotedMessage: null, number: 5 });
    assert.equal(r, null);
});

// --- marker-text fallback ------------------------------------------------------

function quotedMenuBody() {
    const sec = buttonEngine.buildCommandSection('ᴄᴏᴍᴍᴀɴᴅ ɪɴᴅᴇx', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' },
        { cmd: 'alive', desc: 'বট লাইভ স্ট্যাটাস' },
        { cmd: 'owner', desc: 'ওনারের পরিচয় দেখো' }
    ], 1, '.');
    return sec.text + '\n\n' + help.MENU_NUMBER_HINT;
}

test('C/marker: quoted menu text + bot participant resolves without the map', () => {
    help.resetMenuMapForTests();
    const body = quotedMenuBody();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 2,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.deepEqual(r, { trigger: 'alive', total: 3, via: 'quoted-text' });
});

test('C/marker: quoted menu text from SOMEONE ELSE -> null', () => {
    help.resetMenuMapForTests();
    const body = quotedMenuBody();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 2,
        quotedMessage: { conversation: body },
        quotedParticipant: OTHER_JID, botJid: BOT_JID
    });
    assert.equal(r, null);
});

test('C/marker: quoted text WITHOUT the hint/header marker -> null', () => {
    help.resetMenuMapForTests();
    const sec = buttonEngine.buildCommandSection('RANDOM', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' }
    ], 1, '.');
    const r = help.resolveMenuNumberReply({
        stanzaId: 'nope', number: 1,
        quotedMessage: { conversation: sec.text },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.equal(r, null);
});

test('C/marker: out-of-range via quoted text -> outOfRange with total', () => {
    help.resetMenuMapForTests();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 9,
        quotedMessage: { conversation: quotedMenuBody() },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.deepEqual(r, { outOfRange: true, total: 3 });
});

test('C/marker: extractQuotedMenuText unwraps viewOnce interactive menus', () => {
    const body = quotedMenuBody();
    const q = { viewOnceMessage: { message: { interactiveMessage: { body: { text: body } } } } };
    assert.equal(help.extractQuotedMenuText(q), body);
    assert.equal(help.extractQuotedMenuText({ extendedTextMessage: { text: body } }), body);
    assert.equal(help.extractQuotedMenuText({ conversation: body }), body);
    assert.equal(help.extractQuotedMenuText(null), '');
});

test('C/marker: device-suffixed bot JID fallback resolves (B2)', () => {
    help.resetMenuMapForTests();
    const body = quotedMenuBody();
    // Live sock.user.id carries a device suffix (`:47@...`); the quoted
    // participant is the bare JID. Raw string equality never matched.
    const r = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 2,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: '8801869332798:47@s.whatsapp.net'
    });
    assert.deepEqual(r, { trigger: 'alive', total: 3, via: 'quoted-text' });
});

test('C/marker: @lid participant resolves (B2)', () => {
    help.resetMenuMapForTests();
    const body = quotedMenuBody();
    const lid = '214401160331317@lid';
    const r = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 3,
        quotedMessage: { conversation: body },
        quotedParticipant: lid, botJid: lid
    });
    assert.deepEqual(r, { trigger: 'owner', total: 3, via: 'quoted-text' });
    // Device-suffixed @lid bot JID matches the bare @lid participant too.
    const r2 = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 3,
        quotedMessage: { conversation: body },
        quotedParticipant: lid, botJid: '214401160331317:47@lid'
    });
    assert.deepEqual(r2, { trigger: 'owner', total: 3, via: 'quoted-text' });
});

test('C/marker: empty map (post-restart) resolves via quoted text', () => {
    // Simulate a restart: the in-memory map is gone AND the store is
    // empty — only the quoted menu text itself can resolve the number.
    help.resetMenuMapForTests();
    assert.equal(help.menuMapSizeForTests(), 0, 'map is empty after restart');
    const body = quotedMenuBody();
    const r = help.resolveMenuNumberReply({
        stanzaId: 'sent-before-restart', number: 1,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.deepEqual(r, { trigger: 'ping', total: 3, via: 'quoted-text' });
});

test('C/marker: parseNumberedRowsFromText reads the v5.0 `*NN*` badge + legacy `` `NN` ``', () => {
    const rows = help.parseNumberedRowsFromText('*01* ▸ .ping\n*02* ▸ .alive — _x_');
    assert.equal(rows.get(1), 'ping');
    assert.equal(rows.get(2), 'alive');
    // Legacy backtick rows (menus quoted from before v5.0) still parse.
    const legacy = help.parseNumberedRowsFromText('│ `01.` .ping\n│ `02` ▸ `.alive` — _x_');
    assert.equal(legacy.get(1), 'ping');
    assert.equal(legacy.get(2), 'alive');
});

// --- tier gate ---------------------------------------------------------------

test('C/tier: getMenuTriggerPerm reads the registry (botname=owner, link=bot-admin, ping=any)', () => {
    assert.equal(help.getMenuTriggerPerm('botname'), 'owner');
    assert.equal(help.getMenuTriggerPerm('link'), 'bot-admin');
    assert.equal(help.getMenuTriggerPerm('add'), 'admin');
    assert.equal(help.getMenuTriggerPerm('ping'), 'any');
    assert.equal(help.getMenuTriggerPerm('no-such-command'), 'any');
});

test('C/tier: owner-only denied for non-owner, allowed for owner/fromMe', () => {
    const outsider = { isVerifiedOwner: false, isFromMe: false, isGroup: true, isSenderAdmin: true, isBotAdmin: true };
    assert.equal(help.isMenuTriggerAllowed('owner', outsider), false);
    assert.equal(help.isMenuTriggerAllowed('owner', { ...outsider, isVerifiedOwner: true }), true);
    assert.equal(help.isMenuTriggerAllowed('owner', { ...outsider, isFromMe: true }), true);
    // Group admin is NOT enough for owner-only.
    assert.equal(help.isMenuTriggerAllowed('owner', { ...outsider, isSenderAdmin: true }), false);
});

test('C/tier: admin needs group + sender-admin (DM denies)', () => {
    assert.equal(help.isMenuTriggerAllowed('admin', { isGroup: true, isSenderAdmin: true }), true);
    assert.equal(help.isMenuTriggerAllowed('admin', { isGroup: true, isSenderAdmin: false }), false);
    assert.equal(help.isMenuTriggerAllowed('admin', { isGroup: false, isSenderAdmin: true }), false);
});

test('C/tier: bot-admin needs group + bot-admin; any allows everyone', () => {
    assert.equal(help.isMenuTriggerAllowed('bot-admin', { isGroup: true, isBotAdmin: true }), true);
    assert.equal(help.isMenuTriggerAllowed('bot-admin', { isGroup: true, isBotAdmin: false }), false);
    assert.equal(help.isMenuTriggerAllowed('bot-admin', { isGroup: false, isBotAdmin: true }), false);
    assert.equal(help.isMenuTriggerAllowed('any', {}), true);
    assert.equal(help.isMenuTriggerAllowed('any', { isGroup: true }), true);
});

test('C/map: register rejects empty ids/rows; max-200 pruning keeps the newest', () => {
    help.resetMenuMapForTests();
    assert.equal(help.registerMenuMessage('', 'c', [{ n: 1, cmd: 'ping' }]), false);
    assert.equal(help.registerMenuMessage('x', 'c', []), false);
    for (let i = 0; i < 205; i++) {
        help.registerMenuMessage('m' + i, 'c', [{ n: 1, cmd: 'ping' }]);
    }
    assert.ok(help.menuMapSizeForTests() <= 200, 'size ' + help.menuMapSizeForTests());
    assert.equal(help.resolveMenuNumberReply({ stanzaId: 'm204', quotedMessage: null, number: 1 }).trigger, 'ping');
    help.resetMenuMapForTests();
});

// --- v5.0 persistence (B4) ---------------------------------------------------

test('C/store: register writes through to the JSON store (envelope, 48h TTL)', () => {
    help.resetMenuMapForTests();
    assert.equal(help.registerMenuMessage('persist-1', 'chat@g.us', [{ n: 1, cmd: 'ping' }, { n: 2, cmd: 'alive' }]), true);
    const loaded = menuNumberMapStore.loadMenuMap();
    const rec = loaded.find((m) => m.id === 'persist-1');
    assert.ok(rec, 'persisted menu found in the store');
    assert.deepEqual(rec.entries, [[1, 'ping'], [2, 'alive']]);
    assert.equal(rec.chatId, 'chat@g.us');
    // Envelope on disk: { version, updatedAt, payload: { menus } }.
    const raw = JSON.parse(require('node:fs').readFileSync(STORE_TMP, 'utf8'));
    assert.equal(raw.version, 1, 'envelope version');
    assert.ok(Array.isArray(raw.payload.menus), 'envelope payload holds menus');
    help.resetMenuMapForTests();
});

test('C/store: expired (>48h) entries are pruned on load, live ones kept', () => {
    help.resetMenuMapForTests();
    const now = Date.now();
    // Write the envelope RAW (bypassing saveMenuMap's own prune) so this
    // test proves load-time pruning, not save-time pruning.
    const fs = require('node:fs');
    const raw = { version: 1, updatedAt: now, tenantId: null, payload: { menus: [
        { id: 'old-menu', chatId: 'c', entries: [[1, 'ping']], ts: now - menuNumberMapStore.STORE_TTL_MS - 1000 },
        { id: 'fresh-menu', chatId: 'c', entries: [[1, 'ping']], ts: now }
    ] } };
    fs.writeFileSync(STORE_TMP, JSON.stringify(raw), 'utf8');
    const loaded = menuNumberMapStore.loadMenuMap();
    assert.deepEqual(loaded.map((m) => m.id), ['fresh-menu']);
    help.resetMenuMapForTests();
});

test('C/store: cap-200 pruning keeps the newest menus on disk', () => {
    help.resetMenuMapForTests();
    const menus = Array.from({ length: 205 }, (_, i) => ({ id: 's' + i, chatId: 'c', entries: [[1, 'ping']], ts: Date.now() + i }));
    assert.equal(menuNumberMapStore.saveMenuMap(menus), true);
    const loaded = menuNumberMapStore.loadMenuMap();
    assert.equal(loaded.length, 200, 'store capped at 200');
    assert.equal(loaded[loaded.length - 1].id, 's204', 'newest kept');
    help.resetMenuMapForTests();
});
