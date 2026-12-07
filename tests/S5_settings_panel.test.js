'use strict';
/**
 * Maya FINAL DIRECTIVE §5 — D5-2/D5-3/D5-4 settings panel tests.
 * v6.0 Unit 7 (SET-A) — Settings v2.0 core.
 *
 * S5_settings_panel: panel build (23 rows + categories + badges);
 * single_select button shape (FIRST, 5 sections ≤10 rows, descriptions);
 * toggle -> fresh-card refresh (NO plain-text edit anymore); number-reply
 * parse (1->MODE ... 23->LINK LIMIT, wrong number -> nothing);
 * `.set <key> on/off` parse (mode -> public/private VALUE now);
 * `.set linklimit 3` + group keys; non-owner -> lock; warm-up window
 * expiry -> number is not a command; 24h FILE-persisted sessions
 * survive a restart.
 * Grows across D5-2 -> D5-4 (D5-2 covers build/select/refresh/window).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const panel = require('../lib/mayaSettingsPanel');
// v6.0 Unit 7 (SET-A) — the panel now persists number-reply sessions
// to the menu-number-map file: point it at a per-run scratch file so
// the suite never touches the repo's data/ directory (M5 landmine).
const mapStore = require('../lib/menuNumberMapStore');
mapStore.setStorePathForTests(path.join(os.tmpdir(), `maya-s5-panel-map-${process.pid}.json`));
mapStore.clearSettingsSessions();

const ALL_ON = {
    mode: 'public', autostatus: true, autoread: true, autotyping: true,
    autoreact: true, anticall: true, pmblocker: true, antidelete: true,
    human: true, voice: true, autostatusReact: true,
    // মেগা-ল্যান্ডিং M1 ফ্র্যাগমেন্ট B-পরিবার (12–22)।
    antiedit: true, antiviewonce: true, autoai: true, autobio: true,
    autolike: true, chatbotpm: true, presence: 'typing', reaction: '❤️',
    startmessage: true, stealth: true, stickerwm: 'Maya',
    // v6.0 Unit 7 (SET-A) — 23rd row: linklimit (number).
    linklimit: 3
};
const ALL_OFF = {
    mode: 'private', autostatus: false, autoread: false, autotyping: false,
    autoreact: false, anticall: false, pmblocker: false, antidelete: false,
    human: false, voice: false, autostatusReact: false,
    antiedit: false, antiviewonce: false, autoai: false, autobio: false,
    autolike: false, chatbotpm: false, presence: 'online', reaction: 'random',
    startmessage: false, stealth: false, stickerwm: '',
    linklimit: 0
};

test('panel build: 23 rows, sections in order, badges match toggles', () => {
    const rows = panel.buildPanelRows(ALL_ON);
    assert.equal(rows.length, 23);
    assert.deepEqual(rows.map((r) => r.label), [
        'MODE', 'AUTO STATUS', 'AUTO READ', 'AUTO TYPING', 'AUTO REACT',
        'ANTI CALL', 'PM BLOCKER', 'ANTI DELETE', 'HUMAN PERSONA', 'AI/VOICE',
        'AUTO STATUS REACT',
        'ANTI EDIT', 'ANTI VIEW-ONCE', 'AUTO AI', 'AUTO BIO', 'AUTO LIKE',
        'PM CHATBOT', 'PRESENCE', 'REACTION', 'START MESSAGE', 'STEALTH MODE',
        'STICKER WM', 'LINK LIMIT'
    ]);
    // Number badges ride on every row (rendered as `NN. LABEL`).
    assert.deepEqual(rows.map((r) => r.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    assert.equal(rows[0].value, '🟢 PUBLIC');
    for (let i = 1; i < 11; i++) assert.equal(rows[i].value, '🟢 ON', rows[i].label);
    // মেগা-ল্যান্ডিং M1 — B-পরিবার: বুলিয়ান সারি ON, টেক্সট-মানের সারি মান দেখায়।
    for (let i = 11; i < 17; i++) assert.equal(rows[i].value, '🟢 ON', rows[i].label);
    assert.equal(rows[17].value, 'TYPING');
    assert.equal(rows[18].value, '❤️');
    assert.equal(rows[19].value, '🟢 ON');
    assert.equal(rows[20].value, '🟢 ON');
    assert.equal(rows[21].value, '"Maya"');
    // v6.0 Unit 7 (SET-A) — number row shows `N/day`.
    assert.equal(rows[22].value, '3/day');
    const off = panel.buildPanelRows(ALL_OFF);
    assert.equal(off[0].value, '🔒 PRIVATE');
    for (let i = 1; i < 11; i++) assert.equal(off[i].value, '⚪ OFF', off[i].label);
    for (let i = 11; i < 17; i++) assert.equal(off[i].value, '⚪ OFF', off[i].label);
    assert.equal(off[17].value, 'ONLINE');
    assert.equal(off[18].value, 'random');
    assert.equal(off[19].value, '⚪ OFF');
    assert.equal(off[20].value, '⚪ OFF');
    assert.equal(off[21].value, '—');
    assert.equal(off[22].value, '0/day');
    // Missing/partial toggles object -> defaults, never a crash.
    const partial = panel.buildPanelRows({ autostatus: true });
    assert.equal(partial.length, 23);
    assert.equal(partial[1].value, '🟢 ON');
    assert.equal(partial[2].value, '⚪ OFF');
    assert.equal(partial[10].value, '⚪ OFF');
    assert.equal(partial[22].value, '1/day');
});

test('panel categories: CORE 11 / SECURITY 6 / AI 4 / MEDIA 2 (audit §4 map)', () => {
    assert.equal(panel.buildCategoryRows(ALL_ON, 'core').length, 11);
    assert.equal(panel.buildCategoryRows(ALL_ON, 'security').length, 6);
    assert.equal(panel.buildCategoryRows(ALL_ON, 'ai').length, 4);
    assert.equal(panel.buildCategoryRows(ALL_ON, 'media').length, 2);
    assert.deepEqual(panel.buildCategoryRows(ALL_ON, 'media').map((r) => r.label), ['STICKER WM', 'LINK LIMIT']);
    assert.deepEqual(panel.buildCategoryRows(ALL_ON, 'core').map((r) => r.n), [1, 2, 3, 4, 5, 11, 15, 16, 18, 19, 20]);
    assert.deepEqual(panel.buildCategoryRows(ALL_ON, 'nope'), []);
});

test('panel body: 23 numbered rows + number hint line with the 24-hour window', () => {
    const body = panel.buildPanelBody({ toggles: ALL_ON, isGroup: false, prefix: '.' });
    assert.match(body, /01\. MODE:.*🟢 PUBLIC/);
    assert.match(body, /AI\/VOICE:.*🟢 ON/);
    assert.match(body, /AUTO STATUS REACT:.*🟢 ON/);
    assert.match(body, /23\. LINK LIMIT:.*3\/day/);
    assert.match(body, /রিপ্লাই দিয়ে নম্বর লেখো \(1–23\)/);
    assert.match(body, /২৪ ঘণ্টার মধ্যে/);
    assert.doesNotMatch(body, /undefined|NaN/);
});

test('single_select button: 5 sections ≤10 rows, titles ≤24, descriptions ≤72, row ids are `.set <key>` dot-commands', () => {
    const btn = panel.buildSingleSelectButton('.');
    assert.equal(btn.type, 'single_select');
    assert.equal(btn.text, '⚙️ সেটিংস বদলাও');
    assert.equal(btn.sections.length, 5);
    assert.deepEqual(btn.sections.map((s) => s.rows.length), [8, 3, 6, 4, 2]);
    for (const sec of btn.sections) {
        assert.ok(sec.title.length <= 24, sec.title);
        assert.ok(sec.rows.length <= 10, sec.title);
        for (const row of sec.rows) {
            assert.ok(row.title.length <= 24, row.title);
            assert.ok(row.description && row.description.length <= 72, row.title);
        }
    }
    const allRows = btn.sections.flatMap((s) => s.rows);
    assert.equal(allRows.length, 23);
    // v8.0 U7 (§4.2) — the menu's exact row shape: `header: ''` + `id:`.
    // The old `rowId:` field is what WhatsApp never returned, so the
    // `⚙️ সেটিংস বদলাও` button was dead (audit §6.2/R3).
    for (const row of allRows) assert.equal(row.header, '');
    assert.ok(allRows.every((r) => !('rowId' in r)), 'no rowId field remains');
    assert.deepEqual(allRows.map((r) => r.id), [
        '.set mode', '.set autostatus', '.set autoread', '.set autotyping',
        '.set autoreact', '.set autostatusReact', '.set autobio', '.set autolike',
        '.set presence', '.set reaction', '.set startmessage',
        '.set anticall', '.set pmblocker', '.set antidelete',
        '.set antiedit', '.set antiviewonce', '.set stealth',
        '.set human', '.set voice', '.set autoai', '.set chatbotpm',
        '.set stickerwm', '.set linklimit'
    ]);
    // Every row id parses back to its own key via parseSetArgs (tap -> flip).
    // (The linklimit row parses to a toggle at the PARSE level; applying
    // it throws with guidance — a number row cannot flip, see the
    // applyToggle test below.)
    for (const row of allRows) {
        const parsed = panel.parseSetArgs(row.id.replace(/^\.set\s+/, ''));
        assert.equal(parsed.action, 'toggle', row.id);
    }
});

test('panel buttons: single_select FIRST, then the 3 §4 quick_reply (SET-B)', () => {
    const buttons = panel.buildPanelButtons('.');
    assert.equal(buttons.length, 4);
    assert.equal(buttons[0].type, 'single_select');
    assert.equal(buttons[0].text, '⚙️ সেটিংস বদলাও');
    assert.deepEqual(buttons.slice(1).map((b) => b.type), ['quick_reply', 'quick_reply', 'quick_reply']);
    assert.deepEqual(buttons.slice(1).map((b) => b.id), ['.settings presets', '.settings all', '.settings']);
    assert.deepEqual(buttons.slice(1).map((b) => b.text), ['⚡ প্রিসেট মোড', '📋 সব সেটিংস', '🔄 রিফ্রেশ']);
    // v6.0 Unit 8 (SET-B) — ALIVE/PING/SUDO AUDIT buttons are gone.
    const ids = buttons.map((b) => b.id || '');
    assert.ok(!ids.some((id) => /\.(alive|ping|sudo)/.test(id)), JSON.stringify(ids));
});

test('parseSetArgs: `.set <key> on/off`, bare key = toggle, aliases, bad input', () => {
    assert.deepEqual(panel.parseSetArgs('autostatus on'), { key: 'autostatus', action: 'on' });
    assert.deepEqual(panel.parseSetArgs('anticall off'), { key: 'anticall', action: 'off' });
    // v6.0 Unit 7 (SET-A) — mode returns a VALUE now (the old on/off
    // mapping was dead: the store throws on a boolean for mode).
    assert.deepEqual(panel.parseSetArgs('mode private'), { key: 'mode', action: 'set', value: 'private' });
    assert.deepEqual(panel.parseSetArgs('mode public'), { key: 'mode', action: 'set', value: 'public' });
    assert.deepEqual(panel.parseSetArgs('mode on'), { key: 'mode', action: 'set', value: 'public' });
    assert.deepEqual(panel.parseSetArgs('mode off'), { key: 'mode', action: 'set', value: 'private' });
    assert.deepEqual(panel.parseSetArgs('mode'), { key: 'mode', action: 'toggle' });
    assert.deepEqual(panel.parseSetArgs('human'), { key: 'human', action: 'toggle' });
    assert.deepEqual(panel.parseSetArgs('anti-call on'), { key: 'anticall', action: 'on' });
    assert.deepEqual(panel.parseSetArgs('pm-blocker off'), { key: 'pmblocker', action: 'off' });
    assert.deepEqual(panel.parseSetArgs('ai off'), { key: 'voice', action: 'off' });
    assert.deepEqual(panel.parseSetArgs('autostatus-react on'), { key: 'autostatusReact', action: 'on' });
    assert.deepEqual(panel.parseSetArgs('autostatusReact off'), { key: 'autostatusReact', action: 'off' });
    // v6.0 Unit 7 (SET-A) — number key: `.set linklimit 3` (+ range).
    assert.deepEqual(panel.parseSetArgs('linklimit 3'), { key: 'linklimit', action: 'set', value: 3 });
    assert.deepEqual(panel.parseSetArgs('link-limit 0'), { key: 'linklimit', action: 'set', value: 0 });
    assert.equal(panel.parseSetArgs('linklimit 6').error, 'bad-action');
    assert.equal(panel.parseSetArgs('linklimit abc').error, 'bad-action');
    // v6.0 Unit 7 (SET-A) — group keys carry scope: 'group'.
    assert.deepEqual(panel.parseSetArgs('antilink on'), { key: 'antilink', action: 'on', scope: 'group' });
    assert.deepEqual(panel.parseSetArgs('chatbot'), { key: 'chatbot', action: 'toggle', scope: 'group' });
    assert.deepEqual(panel.parseSetArgs('antistatusmention kick'), { key: 'antistatusmention', action: 'set', value: 'kick', scope: 'group' });
    assert.equal(panel.parseSetArgs('antistatusmention ban').error, 'bad-action');
    // HF1-B — `.set callblock` no longer maps to `.anticall` (two
    // different call-blockers); it is an unknown key now.
    assert.equal(panel.parseSetArgs('callblock on').error, 'unknown-key');
    assert.deepEqual(panel.parseSetArgs(''), null);
    assert.deepEqual(panel.parseSetArgs('   '), null);
    assert.equal(panel.parseSetArgs('nope on').error, 'unknown-key');
    assert.equal(panel.parseSetArgs('autostatus maybe').error, 'bad-action');
});

test('HF1-C parseNumberReply: grammar table (bare / on-off / Bengali digits / number value)', () => {
    assert.deepEqual(panel.parseNumberReply('1'), { number: 1, action: 'toggle' });
    assert.deepEqual(panel.parseNumberReply('  22  '), { number: 22, action: 'toggle' });
    assert.deepEqual(panel.parseNumberReply('2 on'), { number: 2, action: 'on' });
    assert.deepEqual(panel.parseNumberReply('2 OFF'), { number: 2, action: 'off' });
    assert.deepEqual(panel.parseNumberReply('১ চালু'), { number: 1, action: 'on' });
    assert.deepEqual(panel.parseNumberReply('১০ বন্ধ'), { number: 10, action: 'off' });
    // v8.0 U7 (§4.1) — the directive's exact pattern also takes অন/অফ.
    assert.deepEqual(panel.parseNumberReply('২ অন'), { number: 2, action: 'on' });
    assert.deepEqual(panel.parseNumberReply('৫ অফ'), { number: 5, action: 'off' });
    assert.deepEqual(panel.parseNumberReply('১১'), { number: 11, action: 'toggle' });
    assert.deepEqual(panel.parseNumberReply('২২'), { number: 22, action: 'toggle' });
    // v6.0 Unit 7 (SET-A) — row 23 (linklimit) + `23 3` value grammar.
    assert.deepEqual(panel.parseNumberReply('23'), { number: 23, action: 'toggle' });
    assert.deepEqual(panel.parseNumberReply('২৩'), { number: 23, action: 'toggle' });
    assert.deepEqual(panel.parseNumberReply('23 3'), { number: 23, action: 'set', value: 3 });
    assert.deepEqual(panel.parseNumberReply('২৩ ৩'), { number: 23, action: 'set', value: 3 });
    assert.equal(panel.parseNumberReply('0'), null);
    assert.equal(panel.parseNumberReply('24'), null);
    assert.equal(panel.parseNumberReply('2 maybe'), null);
    assert.equal(panel.parseNumberReply('hello'), null);
    assert.equal(panel.parseNumberReply(''), null);
    assert.equal(panel.isNumberReplyText('3 off'), true);
    assert.equal(panel.isNumberReplyText('23 3'), true);
    assert.equal(panel.isNumberReplyText('hello'), false);
});

test('HF1-C number-reply: quote-the-panel + "<n> on/off" grammar + Bengali digits (1–23)', () => {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    const ctx = { tenantId: 'root', chatId: '8801869332798@s.whatsapp.net', senderId: '8801869332798@s.whatsapp.net' };
    const q = 'm1';
    // No panel registered yet -> nothing (even with a quote).
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2', quotedStanzaId: q }), null);
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm1' }, now: 1000000 });
    // Bare number quoting the panel -> toggle.
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '1', quotedStanzaId: q, now: 1000000 }), { key: 'mode', number: 1, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '2', quotedStanzaId: q, now: 1000000 }), { key: 'autostatus', number: 2, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '11', quotedStanzaId: q, now: 1000000 }), { key: 'autostatusReact', number: 11, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '12', quotedStanzaId: q, now: 1000000 }), { key: 'antiedit', number: 12, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '22', quotedStanzaId: q, now: 1000000 }), { key: 'stickerwm', number: 22, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '  5  ', quotedStanzaId: q, now: 1000000 }), { key: 'autoreact', number: 5, action: 'toggle' });
    // v6.0 Unit 7 (SET-A) — row 23 + value grammar.
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '23', quotedStanzaId: q, now: 1000000 }), { key: 'linklimit', number: 23, action: 'toggle' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '23 3', quotedStanzaId: q, now: 1000000 }), { key: 'linklimit', number: 23, action: 'set', value: 3 });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '২৩ ৩', quotedStanzaId: q, now: 1000000 }), { key: 'linklimit', number: 23, action: 'set', value: 3 });
    // A numeric value on a boolean row is NOT a number-reply.
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2 3', quotedStanzaId: q, now: 1000000 }), null);
    // "<n> on|off" grammar.
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '2 on', quotedStanzaId: q, now: 1000000 }), { key: 'autostatus', number: 2, action: 'on' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '2 off', quotedStanzaId: q, now: 1000000 }), { key: 'autostatus', number: 2, action: 'off' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '1 চালু', quotedStanzaId: q, now: 1000000 }), { key: 'mode', number: 1, action: 'on' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '3 বন্ধ', quotedStanzaId: q, now: 1000000 }), { key: 'autoread', number: 3, action: 'off' });
    // Bengali digits.
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '২ on', quotedStanzaId: q, now: 1000000 }), { key: 'autostatus', number: 2, action: 'on' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '১১', quotedStanzaId: q, now: 1000000 }), { key: 'autostatusReact', number: 11, action: 'toggle' });
    // No quote / wrong quote -> null (the number is just a number).
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2', now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2 on', now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2', quotedStanzaId: 'other', now: 1000000 }), null);
    // Wrong number / not a number-reply -> null.
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '0', quotedStanzaId: q, now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '24', quotedStanzaId: q, now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: 'hello', quotedStanzaId: q, now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2 please', quotedStanzaId: q, now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2 maybe', quotedStanzaId: q, now: 1000000 }), null);
    // Wrong chat / wrong sender -> null.
    assert.equal(panel.consumeNumberReply({ ...ctx, chatId: 'other@s.whatsapp.net', text: '2', quotedStanzaId: q, now: 1000000 }), null);
    assert.equal(panel.consumeNumberReply({ ...ctx, senderId: 'someoneelse@s.whatsapp.net', text: '2', quotedStanzaId: q, now: 1000000 }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('number-reply window: expiry -> number is not a command (window is 24h)', () => {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    const ctx = { tenantId: 'root', chatId: 'c@s.whatsapp.net', senderId: 's@s.whatsapp.net' };
    const windowMs = panel.numberWindowMs();
    assert.equal(windowMs, 86400000);
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm1' }, now: 1000000 });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '3', quotedStanzaId: 'm1', now: 1000000 + windowMs - 1000 }), { key: 'autoread', number: 3, action: 'toggle' });
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '3', quotedStanzaId: 'm1', now: 1000000 + windowMs + 1000 }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('24h file-persisted session: a restart inside the window keeps the number-reply working', () => {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    const ctx = { tenantId: 'root', chatId: 'persist@s.whatsapp.net', senderId: 'persist@s.whatsapp.net' };
    // Real timestamps here: the store prunes against real Date.now(),
    // so a fake `now` would make the session look 48h+ old on write.
    const t0 = Date.now();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'mp1' }, now: t0 });
    // Simulate a restart: the in-memory map is gone, the file is not.
    panel.resetForTests();
    assert.equal(panel._pendingSizeForTests(), 0);
    const hit = panel.consumeNumberReply({ ...ctx, text: '2', quotedStanzaId: 'mp1', now: t0 + 3600000 });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'toggle' });
    // ...but a file session past its 24h expiry is dead even after restart.
    panel.resetForTests();
    assert.equal(panel.consumeNumberReply({ ...ctx, text: '2', quotedStanzaId: 'mp1', now: t0 + 86400000 + 1000 }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('applyToggle: mode on/off maps to public/private (dead point 2 is dead no more)', async () => {
    const os2 = require('node:os');
    const store = require('../lib/mayaToggleStore');
    const cache = require('../lib/mayaSettingsCache');
    const dir = fs.mkdtempSync(path.join(os2.tmpdir(), 'maya-s5-apply-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    assert.equal((await panel.applyToggle('root', 'mode', 'on')).value, 'public');
    assert.equal((await panel.applyToggle('root', 'mode', 'off')).value, 'private');
    assert.equal((await panel.applyToggle('root', 'mode', 'set', 'public')).value, 'public');
    assert.equal((await panel.applyToggle('root', 'autostatus', 'on')).value, true);
    assert.equal((await panel.applyToggle('root', 'linklimit', 'set', 3)).value, 3);
    // A bare toggle on a number row throws with guidance (it cannot flip).
    await assert.rejects(() => panel.applyToggle('root', 'linklimit', 'toggle'), /মান দাও/);
    await assert.rejects(() => panel.applyToggle('root', 'linklimit', 'set', 9), /0–5/);
});

test('applyToggle: group keys route through the schema engine (fake group store)', async () => {
    const data = { chatbot: {}, antilink: {}, antistatusmention: {} };
    const calls = [];
    const fake = {
        loadUserGroupData: () => data,
        saveUserGroupData: async (d, immediate) => { calls.push(['save', immediate]); return true; },
        setChatbot: async (gid, enabled, opts) => { calls.push(['setChatbot', gid, enabled]); data.chatbot[gid] = { enabled, ownerLocked: !enabled && Boolean(opts?.byOwner) }; },
        setAntilink: async (gid, type, action) => { calls.push(['setAntilink', gid, type, action]); data.antilink[gid] = { enabled: true, action, type }; },
        removeAntilink: async (gid) => { calls.push(['removeAntilink', gid]); delete data.antilink[gid]; }
    };
    const gid = '120363000000000001@g.us';
    assert.deepEqual(await panel.applyToggle('root', 'antilink', 'on', undefined, { chatId: gid, groupStore: fake }), { key: 'antilink', value: true, source: 'group' });
    assert.equal(data.antilink[gid].enabled, true);
    assert.deepEqual(await panel.applyToggle('root', 'antilink', 'off', undefined, { chatId: gid, groupStore: fake }), { key: 'antilink', value: false, source: 'group' });
    assert.equal(data.antilink[gid], undefined);
    assert.deepEqual(await panel.applyToggle('root', 'chatbot', 'toggle', undefined, { chatId: gid, groupStore: fake }), { key: 'chatbot', value: true, source: 'group' });
    assert.deepEqual(await panel.applyToggle('root', 'antistatusmention', 'set', 'kick', { chatId: gid, groupStore: fake }), { key: 'antistatusmention', value: 'kick', source: 'group' });
    assert.equal(data.antistatusmention[gid], 'kick');
    // No chatId -> a group key throws instead of silently doing nothing.
    await assert.rejects(() => panel.applyToggle('root', 'antilink', 'on'), /শুধু গ্রুপে/);
});

test('refreshPanel: NEVER edits to plain text — deletes the stale card, sends a fresh interactive card', async () => {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    const ctx = { tenantId: 'root', chatId: 'c@s.whatsapp.net', senderId: 's@s.whatsapp.net' };
    const calls = [];
    const sock = { sendMessage: async (chatId, msg) => { calls.push([chatId, msg]); return { key: { id: 'new1' } }; } };
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm1' }, now: 1000000 });
    let cardBody = '';
    const sendCard = async (body) => { cardBody = body; return { key: { id: 'm2' } }; };
    const r1 = await panel.refreshPanel(sock, { ...ctx, toggles: ALL_ON, sendCard, now: 1000000 });
    assert.equal(r1.refreshed, 'new');
    // First call DELETES the stale panel message (no `edit` anywhere).
    assert.deepEqual(calls[0][1], { delete: { id: 'm1' } });
    assert.ok(!calls.some(([, msg]) => 'edit' in (msg || {})), 'no plain-text edit must happen');
    assert.match(cardBody, /AUTO STATUS:.*🟢 ON/);
    assert.match(cardBody, /23\. LINK LIMIT:.*3\/day/);
    const pending = panel.getPending({ ...ctx, now: 1000000 });
    assert.deepEqual(pending.messageKey, { id: 'm2' });

    // Delete throws -> sendCard still runs, still 'new'.
    const sockFail = { sendMessage: async () => { throw new Error('delete gone'); } };
    let cardBody2 = '';
    const sendCard2 = async (body) => { cardBody2 = body; return { key: { id: 'm3' } }; };
    const r2 = await panel.refreshPanel(sockFail, { ...ctx, toggles: ALL_OFF, sendCard: sendCard2, now: 1000000 });
    assert.equal(r2.refreshed, 'new');
    assert.match(cardBody2, /AUTO STATUS:.*⚪ OFF/);

    // No stored key, no sendCard -> 'none', never throws.
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    const r3 = await panel.refreshPanel(sock, { ...ctx, toggles: ALL_ON, now: 1000000 });
    assert.equal(r3.refreshed, 'none');
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('settings.js wiring: panel render + category rows + panel buttons + registerPanelSent present', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'commands', 'settings.js'), 'utf8');
    assert.match(src, /mayaSettingsPanel/);
    assert.match(src, /buildCategoryRows\(panelToggles, 'core'\)/);
    assert.match(src, /buildPanelButtons\(prefix\)/);
    assert.match(src, /buildPanelRows\(panelToggles\)/);
    assert.match(src, /registerPanelSent/);
    assert.match(src, /getAllToggles\(panelTenantId\)/);
    // single_select is FIRST in the button array now (buildPanelButtons
    // puts it first; the old 4-quick_reply-first order is gone).
    assert.doesNotMatch(src, /const buttons = \[\n\s+\{ text: 'SUDO AUDIT/);
});

test('main.js wiring (D5-3 target): `.settings` branch exists for the toggle intercept', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /if \(base === '\.settings'\)/);
});

// ── D5-3: number-reply window + `.set <key> on/off` parsing in main.js ──

test('D5-3 pending-key: `${tenantId}:${chatId}:${senderId}` — same chat, other tenant does not match', () => {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    panel.registerPanelSent({ tenantId: 'root', chatId: 'c@s.whatsapp.net', senderId: 's@s.whatsapp.net', messageKey: { id: 'm1' }, now: 1000000 });
    assert.deepEqual(
        panel.consumeNumberReply({ tenantId: 'root', chatId: 'c@s.whatsapp.net', senderId: 's@s.whatsapp.net', text: '2', quotedStanzaId: 'm1', now: 1000000 }),
        { key: 'autostatus', number: 2, action: 'toggle' }
    );
    // Same chat + sender, different tenant -> no window.
    assert.equal(
        panel.consumeNumberReply({ tenantId: 'tenantB', chatId: 'c@s.whatsapp.net', senderId: 's@s.whatsapp.net', text: '2', quotedStanzaId: 'm1', now: 1000000 }),
        null
    );
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('D5-3 main.js: number-reply hook is owner-only, Self-Chat/owner-DM only, quote-the-panel + grammar (1–23)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    // Shared grammar (bare 1-23 / "<n> on|off" / Bengali digits) + the
    // reply must quote the panel (stanzaId match). The 1–23 range itself
    // is pinned by the parseNumberReply grammar test above.
    assert.match(src, /consumeNumberReply/);
    assert.match(src, /isNumberReplyText/);
    assert.match(src, /quotedStanzaId/);
    assert.match(src, /stanzaId/);
    assert.match(src, /isVerifiedOwner \|\| isFromMe/);
    assert.match(src, /_isOwnerDm/);
    assert.match(src, /chatId === _ownerJid/);
    // The hook consumes the window and flips with the parsed action +
    // value, then returns (no chatbot reply). SET-A: applyToggle errors
    // are surfaced as a 1-line reply instead of swallowed.
    assert.match(src, /applyToggle\?\.\(_tenantId, _hit\.key, _hit\.action, _hit\.value\)/);
    assert.match(src, /buildPanelButtons\?\./);
});

test('D5-3 main.js: `.set <key> on/off` intercept flips/sets + refreshes; reload/safe fall through', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /parseSetArgs\?\.\(args\)/);
    assert.match(src, /applyToggle\?\.\(_tenantId, _parsed\.key, _parsed\.action, _parsed\.value, \{ chatId, isGroup \}\)/);
    assert.match(src, /refreshPanel\?\.\(sock/);
    // Unknown first word (reload / safe / anything not a toggle key) must
    // NOT be swallowed: only a parsed key (or a bad-action on a known
    // key) returns early; everything else reaches execMod('settings').
    assert.match(src, /_parsed\.error === 'bad-action'/);
    assert.match(src, /reload\|safe/);
    assert.match(src, /execMod\('settings'/);
    // SET-A: group keys in a DM get a hint; applyToggle errors surface.
    assert.match(src, /_parsed\.scope === 'group' && !isGroup/);
});

test('D5-3 main.js: non-owner number reply cannot flip (owner gate precedes consume)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const hookIdx = src.indexOf('consumeNumberReply');
    assert.ok(hookIdx > 0);
    // The owner check appears in the same if-condition that guards the hook.
    // v8.0 U7 — the guard-to-call distance grew past the old fixed 1200-char
    // window (the quoted-text fallback inputs are computed between them),
    // so anchor on the guard line itself instead of a fixed window.
    const guardIdx = src.indexOf('if (mayaSettingsPanelMod && rawText');
    assert.ok(guardIdx > 0 && guardIdx < hookIdx, 'guard precedes consume');
    const guard = src.slice(guardIdx, hookIdx);
    assert.match(guard, /isVerifiedOwner/);
    assert.match(guard, /isFromMe/);
});

// ── D5-4: MODE single-source + `.voice`/`.human` path check + Q28 scope ──

test('D5-4 `.human` path: toggle store reads the REAL source (chatbot_pro_config.json humanMode)', async () => {
    const os2 = require('node:os');
    const store = require('../lib/mayaToggleStore');
    const cache = require('../lib/mayaSettingsCache');
    const dir = fs.mkdtempSync(path.join(os2.tmpdir(), 'maya-s5-human-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    // Real `.human` source says OFF, dead userGroupData field says ON -> OFF wins.
    fs.writeFileSync(path.join(dir, 'chatbot_pro_config.json'), JSON.stringify({ humanMode: false }));
    fs.writeFileSync(path.join(dir, 'userGroupData.json'), JSON.stringify({ humanPersona: true }));
    assert.equal(await store.getToggle('root', 'human'), false);
    const det = await store.getToggleDetailed('root', 'human');
    assert.equal(det.source, 'legacy:chatbot_pro_config.json');
    // Config file without humanMode -> dead-field fallback still works.
    fs.writeFileSync(path.join(dir, 'chatbot_pro_config.json'), JSON.stringify({}));
    cache.resetForTests();
    assert.equal(await store.getToggle('root', 'human'), true);
});

test('D5-4 `.voice` path: toggle store reads voice_prefs.json globalMode (off = OFF)', async () => {
    const os2 = require('node:os');
    const store = require('../lib/mayaToggleStore');
    const cache = require('../lib/mayaSettingsCache');
    const dir = fs.mkdtempSync(path.join(os2.tmpdir(), 'maya-s5-voice-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    fs.writeFileSync(path.join(dir, 'voice_prefs.json'), JSON.stringify({ globalMode: 'off' }));
    assert.equal(await store.getToggle('root', 'voice'), false);
    fs.writeFileSync(path.join(dir, 'voice_prefs.json'), JSON.stringify({ globalMode: 'auto' }));
    cache.resetForTests();
    assert.equal(await store.getToggle('root', 'voice'), true);
    // Top-level `enabled` wins over globalMode when present.
    fs.writeFileSync(path.join(dir, 'voice_prefs.json'), JSON.stringify({ globalMode: 'auto', enabled: false }));
    cache.resetForTests();
    assert.equal(await store.getToggle('root', 'voice'), false);
});

test('D5-4 MODE single-source: `.mode` writes the store (tenant root) + status reads it', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /setToggle\?\.\('root', 'mode'/);
    assert.match(src, /getToggle\?\.\('root', 'mode'\)/);
    assert.match(src, /botPublicMode = \(_res\.value === 'public'\)/);
    // No remaining bare in-memory-only write in the `.mode` branch.
    const branchIdx = src.indexOf("if (base === '.mode')");
    const branch = src.slice(branchIdx, branchIdx + 2200);
    assert.doesNotMatch(branch, /botPublicMode = false;\s*\n\s*else if/);
});

test('D5-4 Q28 scope separation: invalidating ui scope never drops a security toggle', async () => {
    const os2 = require('node:os');
    const store = require('../lib/mayaToggleStore');
    const cache = require('../lib/mayaSettingsCache');
    const dir = fs.mkdtempSync(path.join(os2.tmpdir(), 'maya-s5-scope-'));
    store.setDataDirForTests(dir);
    cache.resetForTests();
    await store.setToggle('root', 'anticall', true);
    assert.equal(await store.getToggle('root', 'anticall'), true);
    cache.invalidate('root', 'ui');
    assert.equal(await store.getToggle('root', 'anticall'), true);
    cache.invalidate('root', 'security');
    assert.equal(await store.getToggle('root', 'anticall'), true);
    assert.equal(store.scopeForKey('anticall'), 'security');
});
