'use strict';
// v6.0 Unit 8 (SET-B) — Settings §4 UI guard.
// Pins the audit §4 rules on the RENDERED settings text/buttons, not
// on source comments: divider ≤18 chars, no 🐏 (U+1F40F), no backtick
// anywhere in settings text, ≤4 buttons per card, and the footer is
// exactly lib/ui/brandFooter.js (never an invented one).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const panel = require('../lib/mayaSettingsPanel');
const settingsCommand = require('../commands/settings');
const brandFooter = require('../lib/ui/brandFooter');
const store = require('../lib/mayaToggleStore');

const RAM_GOAT = '\u{1F40F}';
const BRAND_FOOTER = '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ';

function collectText(value, out = []) {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((v) => collectText(v, out));
    else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectText(v, out));
    return out;
}

test('ui guard: settings frame divider is 18 chars (audit §4: 24 was too long)', () => {
    const frame = settingsCommand.buildSettingsFrame('Core & Automation', [
        { icon: '⚙️', label: 'MODE', value: 'PUBLIC' }
    ]);
    const lines = String(frame).split('\n');
    const dividers = lines.filter((l) => /^━+$/.test(l.trim()));
    assert.ok(dividers.length >= 1, 'a divider line must exist');
    for (const d of dividers) assert.ok(d.trim().length <= 18, `divider ${d.trim().length} chars: ${d}`);
});

test('ui guard: no 🐏 anywhere in rendered settings text (use 💾/📊)', () => {
    const texts = [];
    texts.push(...collectText(panel.buildPanelBody({ isGroup: false, prefix: '.' })));
    texts.push(...collectText(panel.buildPanelBody({ isGroup: true, prefix: '.' })));
    texts.push(...collectText(settingsCommand.buildSettingsFrame('Core & Automation', [
        { icon: '💾', label: 'RAM USAGE', value: '100MB' }
    ])));
    texts.push(...collectText(settingsCommand.buildSettingsTips({ isGroup: false, prefix: '.' })));
    texts.push(...collectText(settingsCommand.buildSettingsTips({ isGroup: true, prefix: '.' })));
    for (const t of texts) assert.ok(!t.includes(RAM_GOAT), `🐏 found in: ${t}`);
});

test('ui guard: no backticks in any rendered settings text (clean bold instead)', () => {
    const texts = [];
    texts.push(...collectText(panel.buildPanelBody({ isGroup: false, prefix: '.' })));
    texts.push(...collectText(panel.buildPanelBody({ isGroup: true, prefix: '.' })));
    texts.push(...collectText(panel.buildPanelButtons('.')));
    texts.push(...collectText(settingsCommand.buildSettingsTips({ isGroup: false, prefix: '.' })));
    texts.push(...collectText(settingsCommand.buildSettingsTips({ isGroup: true, prefix: '.' })));
    // The settings footer itself.
    texts.push(settingsCommand.getSettingsFooter('Maya', 'Doraemon'));
    for (const t of texts) assert.ok(!t.includes('`'), `backtick found in: ${t}`);
});

test('ui guard: ≤4 buttons per settings card, single_select FIRST', () => {
    const buttons = panel.buildPanelButtons('.');
    assert.ok(buttons.length <= 4, `buttons: ${buttons.length}`);
    assert.equal(buttons[0].type, 'single_select');
    const ids = buttons.map((b) => b.id || '');
    assert.ok(!ids.some((id) => /\.(alive|ping|sudo)/.test(id)), 'no ALIVE/PING/SUDO buttons');
});

test('ui guard: settings footer IS the brandFooter constant', () => {
    assert.equal(brandFooter.BRAND_FOOTER, BRAND_FOOTER);
    assert.equal(brandFooter.BRAND_FOOTER_TEXT, `_${BRAND_FOOTER}_`);
    // The settings command consumes the same constant (never invents one).
    const footer = settingsCommand.getSettingsFooter('Maya', 'Doraemon');
    assert.ok(footer.includes(BRAND_FOOTER), footer);
    // appendFooter is idempotent on a line array — one footer, never doubled.
    const once = brandFooter.appendFooter(['hello']);
    assert.deepEqual(brandFooter.appendFooter(once), once);
    assert.ok(once.includes(brandFooter.BRAND_FOOTER_TEXT));
});

test('ui guard: .settings history renders last-15 entries, Dhaka time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-uihist-'));
    store.setDataDirForTests(dir);
    const history = require('../lib/settings/history');
    const io = require('../lib/settings/io');
    history.setDataDirForTests(dir);
    history.record('root', { actor: 'owner', type: 'toggle', key: 'autostatus', label: 'AUTO STATUS', oldValue: false, newValue: true, via: 'number' });
    const entries = history.list('root', 15);
    assert.equal(entries.length, 1);
    const text = io.renderHistoryText(entries);
    assert.ok(text.includes('AUTO STATUS'), text);
    assert.ok(text.includes('ON'), text);
    // Date pin is derived from today (Dhaka), not hardcoded — the literal
    // '02 Dec' failed at 00:03 on 03 Dec 2026 (midnight rollover, not a
    // handler bug: the render itself was correct, "03 Dec, 00:03").
    const dhakaToday = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short' }).format(new Date());
    assert.ok(text.includes(dhakaToday), text);
    assert.ok(!text.includes('`'), text);
    assert.ok(!text.includes(RAM_GOAT), text);
    fs.rmSync(dir, { recursive: true, force: true });
});
