'use strict';
// v8.0 U7 (§4) — settings hard-lock interceptor: quoted-text fallback +
// drawer row `id` shape.
//
// Fallback contract (lib/mayaSettingsPanel.js consumeNumberReply):
//   stanzaId miss + live window + bot-sent quote whose text carries a
//   settings marker (SETTINGS / CONTROL PANEL / সেটিংস) -> toggle.
//   Anything else -> null: non-bot quote, marker-less quote, no quote,
//   expired window. The window is never revived by the fallback.
// Drawer contract: single_select rows use the menu's exact shape
// (`header: ''` + `id:`); no `rowId` anywhere in the settings drawer
// or the preset picker (the old `rowId:` field is what WhatsApp never
// returned, so the `⚙️ সেটিংস বদলাও` button was dead — audit §6.2/R3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const panel = require('../lib/mayaSettingsPanel');
// Same isolation as tests/S5_settings_panel.test.js: a per-run scratch
// file so the suite never touches the repo's data/ directory.
const mapStore = require('../lib/menuNumberMapStore');
mapStore.setStorePathForTests(path.join(os.tmpdir(), `maya-v80-u7-map-${process.pid}.json`));

function freshCtx() {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
    return { tenantId: 'root', chatId: 'u7chat@s.whatsapp.net', senderId: 'u7sender@s.whatsapp.net' };
}

// A quoted settings panel as WhatsApp delivers it: interactive card,
// marker in the header title + subtitle, numbered rows in the body.
function quotedPanel({ title = 'PRIME MONIR • SETTINGS', subtitle = '⚙️ GLOBAL CONTROL PANEL', body = '01. MODE: 🟢 PUBLIC\n02. AUTO STATUS: ⚪ OFF' } = {}) {
    return { interactiveMessage: { body: { text: body }, header: { title, subtitle } } };
}

test('U7/1 fallback: stale-panel quote toggles via quoted text (the 21:48 `2 on` case)', () => {
    const ctx = freshCtx();
    // The LIVE window holds the fresh panel (m2); the user quoted the
    // OLDER panel (m1) — refreshPanel re-registered the window, so the
    // stanzaId check misses. The quoted text still says SETTINGS.
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    const hit = panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: true, now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/2 fallback: Bengali digits `২ অন` toggle via quoted text', () => {
    const ctx = freshCtx();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    const hit = panel.consumeNumberReply({
        ...ctx, text: '২ অন', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: true, now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/3 fallback: null panel key + bot quote + marker still toggles (failure mode 2)', () => {
    const ctx = freshCtx();
    // The panel was sent but its key never stored (null) — the stanzaId
    // path can never match, so the fallback is the only way `2 on` works.
    panel.registerPanelSent({ ...ctx, messageKey: null, now: 1000000 });
    const hit = panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: true, now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/4 fallback negative: non-bot quote never toggles', () => {
    const ctx = freshCtx();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    assert.equal(panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: false, now: 1000000
    }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/5 fallback negative: marker-less bot quote never toggles', () => {
    const ctx = freshCtx();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    const notAPanel = { interactiveMessage: { body: { text: 'hello, how are you?' }, header: { title: 'CHAT', subtitle: '' } } };
    assert.equal(panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: notAPanel, quotedFromBot: true, now: 1000000
    }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/6 fallback negative: no quote at all never toggles', () => {
    const ctx = freshCtx();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    assert.equal(panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: null, quotedFromBot: true, now: 1000000
    }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/7 fallback negative: expired window never toggles, even with a bot panel quote', () => {
    const ctx = freshCtx();
    const windowMs = panel.numberWindowMs();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm2' }, now: 1000000 });
    assert.equal(panel.consumeNumberReply({
        ...ctx, text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: true, now: 1000000 + windowMs + 1000
    }), null);
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/8 primary path unchanged: stanzaId match still works with no quoted message', () => {
    const ctx = freshCtx();
    panel.registerPanelSent({ ...ctx, messageKey: { id: 'm1' }, now: 1000000 });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '2 on', quotedStanzaId: 'm1', now: 1000000 }), { key: 'autostatus', number: 2, action: 'on' });
    assert.deepEqual(panel.consumeNumberReply({ ...ctx, text: '5 off', quotedStanzaId: 'm1', now: 1000000 }), { key: 'autoreact', number: 5, action: 'off' });
    panel.resetForTests();
    mapStore.clearSettingsSessions();
});

test('U7/9 extractQuotedPanelText reads body + header title + header subtitle', () => {
    // Marker in the body only.
    assert.ok(panel.isSettingsPanelText(panel.extractQuotedPanelText(
        { interactiveMessage: { body: { text: 'সেটিংস প্যানেল' }, header: { title: '', subtitle: '' } } }
    )));
    // Marker in the header title only (the live panel's real shape).
    assert.ok(panel.isSettingsPanelText(panel.extractQuotedPanelText(
        { interactiveMessage: { body: { text: '01. MODE' }, header: { title: 'PRIME MONIR • SETTINGS', subtitle: '' } } }
    )));
    // Marker in the header subtitle only.
    assert.ok(panel.isSettingsPanelText(panel.extractQuotedPanelText(
        { interactiveMessage: { body: { text: '01. MODE' }, header: { title: 'X', subtitle: 'GLOBAL CONTROL PANEL' } } }
    )));
    // Ephemeral-wrapped panel.
    assert.ok(panel.isSettingsPanelText(panel.extractQuotedPanelText(
        { ephemeralMessage: { message: quotedPanel() } }
    )));
    // Lowercase markers still match; plain text does not.
    assert.equal(panel.isSettingsPanelText('settings overview'), true);
    assert.equal(panel.isSettingsPanelText('control panel'), true);
    assert.equal(panel.isSettingsPanelText('hello, how are you?'), false);
    assert.equal(panel.extractQuotedPanelText(null), '');
    assert.equal(panel.extractQuotedPanelText({}), '');
});

test('U7/10 drawer rows use the menu shape (`header: \'\'` + `id:`), no `rowId`', () => {
    const btn = panel.buildSingleSelectButton('.');
    assert.equal(btn.type, 'single_select');
    const allRows = btn.sections.flatMap((s) => s.rows);
    assert.equal(allRows.length, 23);
    for (const row of allRows) {
        assert.equal(row.header, '', row.title);
        assert.ok(typeof row.id === 'string' && row.id.startsWith('.set '), row.title);
        assert.ok(!('rowId' in row), row.title);
    }
    // The preset picker (commands/settings.js) uses the same shape, and
    // the null-panel-key warn is present at the register call site.
    const src = fs.readFileSync(path.join(__dirname, '../commands/settings.js'), 'utf8');
    assert.ok(!src.includes('rowId:'), 'no rowId: remains in commands/settings.js');
    assert.ok(src.includes('id: `${prefix}settings preset ${p.id}`'), 'preset rows use id');
    assert.ok(src.includes('panel sent without a message key'), 'null panel key is warned loudly');
});

// ─────────────────────────────────────────────────────────────────────
// v8.0 U14 (item 1) — pending-key canonicalization: the live 2026-12-03
// failure was register-with-bare-JID vs lookup-with-device-suffixed-JID
// (`.settings` panel "2 on" fell through to the AI handler). The key
// must be identical for both forms — and a phone must never merge with
// the same digits as a LID.
// ─────────────────────────────────────────────────────────────────────

const U14_OWNER_BARE = '8801869332798@s.whatsapp.net';
const U14_OWNER_DEV = '8801869332798:47@s.whatsapp.net';
const U14_CHAT = '8801869332798@s.whatsapp.net'; // Self-Chat (DM with the owner)

function u14Cleanup() {
    panel.resetForTests();
    mapStore.clearSettingsSessions();
}

test('U14/1 settings window: register bare JID, consume :47-suffixed → hits {key:autostatus, number:2, action:on}', () => {
    freshCtx();
    panel.registerPanelSent({ tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_BARE, messageKey: { id: 'm-panel' }, now: 1000000 });
    const hit = panel.consumeNumberReply({
        tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_DEV,
        text: '2 on', quotedStanzaId: 'm-panel', now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    u14Cleanup();
});

test('U14/2 settings window: register :47-suffixed, consume bare → hits', () => {
    freshCtx();
    panel.registerPanelSent({ tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_DEV, messageKey: { id: 'm-panel' }, now: 1000000 });
    const hit = panel.consumeNumberReply({
        tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_BARE,
        text: '2 on', quotedStanzaId: 'm-panel', now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    u14Cleanup();
});

test('U14/3 settings window: LID form matches its own device-suffixed form, never the same-digits phone', () => {
    freshCtx();
    const LID = '123456789012345@lid';
    const LID_DEV = '123456789012345:99@lid';
    const PHONE_SAME_DIGITS = '123456789012345@s.whatsapp.net';
    panel.registerPanelSent({ tenantId: 'root', chatId: U14_CHAT, senderId: LID, messageKey: { id: 'm-lid' }, now: 1000000 });
    const hitLid = panel.consumeNumberReply({
        tenantId: 'root', chatId: U14_CHAT, senderId: LID_DEV,
        text: '2 on', quotedStanzaId: 'm-lid', now: 1000000
    });
    assert.deepEqual(hitLid, { key: 'autostatus', number: 2, action: 'on' });
    const hitPhone = panel.consumeNumberReply({
        tenantId: 'root', chatId: U14_CHAT, senderId: PHONE_SAME_DIGITS,
        text: '2 on', quotedStanzaId: 'm-lid', now: 1000000
    });
    assert.equal(hitPhone, null, 'same digits as a phone must NOT open the LID window');
    u14Cleanup();
});

test('U14/4 settings window: stale-panel quoted-text fallback works cross-form (the live 15:18 case)', () => {
    freshCtx();
    // Register bare; the reply quotes an OLDER panel (stanzaId miss) with
    // a :47-suffixed sender — the quoted-text fallback must still hit.
    panel.registerPanelSent({ tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_BARE, messageKey: { id: 'm2' }, now: 1000000 });
    const hit = panel.consumeNumberReply({
        tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_DEV,
        text: '2 on', quotedStanzaId: 'm1',
        quotedMessage: quotedPanel(), quotedFromBot: true, now: 1000000
    });
    assert.deepEqual(hit, { key: 'autostatus', number: 2, action: 'on' });
    u14Cleanup();
});

test('U14/5 getPending: bare vs :47-suffixed resolve to the same entry', () => {
    freshCtx();
    panel.registerPanelSent({ tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_BARE, messageKey: { id: 'm-panel' }, now: 1000000 });
    const entry = panel.getPending({ tenantId: 'root', chatId: U14_CHAT, senderId: U14_OWNER_DEV, now: 1000000 });
    assert.ok(entry, 'suffixed lookup must find the bare-registered entry');
    assert.equal(entry.messageKey.id, 'm-panel');
    u14Cleanup();
});
