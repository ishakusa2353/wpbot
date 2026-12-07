'use strict';
/**
 * Maya F1 — settings.maya.formatter ব্লক যাচাই (kill-switch + থ্রেশহোল্ড)।
 *
 *  - ব্লক আছে, ৭টি key হুবহু formatter-এর getFormatterConfig()-এর
 *    DEFAULT_FORMATTER_CONFIG-এর সাথে মেলে (না মিললে ডিফল্ট চলত, নীরবে)।
 *  - ডিফল্ট মান: enabled true, Read More 1000/15 (AI 1500), 12 সারি/কার্ড,
 *    value 38 অক্ষর, divider `━` (U2-Q2)।
 *  - getFormatterConfig() settings-ব্লক থেকে মান তুলে নেয় (env খালি থাকলে)।
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const settings = require('../settings');
const formatter = require('../lib/mayaFormatter');

test('F1: settings.maya.formatter ব্লক আছে, ৭টি key + সঠিক ডিফল্ট', () => {
    const block = settings.maya && settings.maya.formatter;
    assert.ok(block && typeof block === 'object', 'formatter ব্লক নেই');
    assert.deepEqual(Object.keys(block).sort(), [
        'aiReadMoreChars', 'dividerChar', 'enabled', 'maxRowsPerCard',
        'maxValueChars', 'readMoreChars', 'readMoreLines'
    ]);
    assert.equal(block.enabled, true, 'kill-switch ডিফল্ট ON');
    assert.equal(block.readMoreChars, 1000, 'Read More 1000 অক্ষর (U2-Q3)');
    assert.equal(block.readMoreLines, 15, 'Read More 15 লাইন (U2-Q3)');
    assert.equal(block.aiReadMoreChars, 1500, 'AI Read More 1500 (U2-Q3)');
    assert.equal(block.maxRowsPerCard, 12, '12 সারি/কার্ড');
    assert.equal(block.maxValueChars, 38, 'value 38 অক্ষর');
    assert.equal(block.dividerChar, '━', 'divider একক-সোর্স (U2-Q2)');
});

test('F1: getFormatterConfig() settings-ব্লকের মান তুলে নেয়', () => {
    const savedEnv = {
        MAYA_FMT_ENABLED: process.env.MAYA_FMT_ENABLED,
        MAYA_FMT_READMORE_CHARS: process.env.MAYA_FMT_READMORE_CHARS,
        MAYA_FMT_READMORE_LINES: process.env.MAYA_FMT_READMORE_LINES,
        MAYA_FMT_AI_READMORE_CHARS: process.env.MAYA_FMT_AI_READMORE_CHARS
    };
    try {
        for (const k of Object.keys(savedEnv)) delete process.env[k];
        const cfg = formatter.getFormatterConfig();
        assert.equal(cfg.enabled, true);
        assert.equal(cfg.readMoreChars, 1000);
        assert.equal(cfg.readMoreLines, 15);
        assert.equal(cfg.aiReadMoreChars, 1500);
        assert.equal(cfg.maxRowsPerCard, 12);
        assert.equal(cfg.maxValueChars, 38);
        assert.equal(cfg.dividerChar, '━');
    } finally {
        for (const k of Object.keys(savedEnv)) {
            if (savedEnv[k] === undefined) delete process.env[k];
            else process.env[k] = savedEnv[k];
        }
    }
});

test('F1: kill-switch OFF (MAYA_FMT_ENABLED=false) → formatter বন্ধ', () => {
    const prev = process.env.MAYA_FMT_ENABLED;
    try {
        process.env.MAYA_FMT_ENABLED = 'false';
        assert.equal(formatter.getFormatterConfig().enabled, false);
    } finally {
        if (prev === undefined) delete process.env.MAYA_FMT_ENABLED;
        else process.env.MAYA_FMT_ENABLED = prev;
    }
});

// v6.0 Unit 7 (SET-A) — zero-truncation: every settings category card
// renders ALL its rows (no `… +আরও Nটি` fold line). The old single
// 22-row card folded 10 rows; the new per-category cards (CORE 11 /
// SECURITY 6 / AI 4 / MEDIA 2) + group cards (8+6) + overview (6) all
// sit under the formatter's 12-row cap, so the fold never fires.
// Rendered through the same kvRow path commands/settings.js uses.
test('F1: SET-A zero-truncation — every settings card shows all rows, no fold line', () => {
    const panel = require('../lib/mayaSettingsPanel');
    const buttonEngine = require('../lib/buttonEngine');
    const toggles = {
        mode: 'public', autostatus: true, autoread: true, autotyping: true,
        autoreact: true, anticall: true, pmblocker: true, antidelete: true,
        human: true, voice: true, autostatusReact: true,
        antiedit: true, antiviewonce: true, autoai: true, autobio: true,
        autolike: true, chatbotpm: true, presence: 'typing', reaction: '❤️',
        startmessage: true, stealth: true, stickerwm: 'Maya', linklimit: 3
    };
    const render = (rows) => rows.map((r) => {
        const num = Number.isInteger(r.n) ? `${String(r.n).padStart(2, '0')}. ` : '';
        return formatter.kvRow([r.icon, buttonEngine.toSmallCaps(num + r.label)].filter(Boolean).join(' '), String(r.value));
    });
    for (const cat of ['core', 'security', 'ai', 'media']) {
        const rows = panel.buildCategoryRows(toggles, cat);
        assert.ok(rows.length <= 12, `${cat}: ${rows.length} rows`);
        const card = formatter.card({ title: cat, rows: render(rows) });
        assert.doesNotMatch(card, /\+আরও/, `${cat} card must not fold`);
        // Every row label is visible in the rendered card.
        for (const r of rows) assert.ok(card.includes(buttonEngine.toSmallCaps(r.label)), `${cat}: ${r.label} missing`);
    }
    // The OLD shape (all 23 rows through one card) WOULD fold — the
    // cap itself is unchanged (12), the split is what fixes it.
    const allRows = panel.buildPanelRows(toggles);
    assert.equal(allRows.length, 23);
    const folded = formatter.card({ title: 'all', rows: render(allRows) });
    assert.match(folded, /\+আরও 11টি/, '23 rows in one card still folds (cap holds)');
    // Group cards (8+6) + overview (6) also never fold.
    const group8 = Array.from({ length: 8 }, (_, i) => `সারি ${i + 1}`);
    const group6 = Array.from({ length: 6 }, (_, i) => `সারি ${i + 1}`);
    assert.doesNotMatch(formatter.card({ title: 'g1', rows: group8 }), /\+আরও/);
    assert.doesNotMatch(formatter.card({ title: 'g2', rows: group6 }), /\+আরও/);
});
