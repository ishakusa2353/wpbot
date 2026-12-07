// Screenshot Fix Round — Issue B: menu descriptions repeat the name.
// Sweep: every command the menu can show must carry a REAL Bengali
// description — never 'কমান্ড: <name>', never its own name, never empty.
// node:test, run with node_modules: `CI=true node --test tests/menu-desc-sweep.test.js`
'use strict';

const assert = require('node:assert');
const path = require('path');
const test = require('node:test');

const { scanCommands, FALLBACK_META } = require('../lib/mayaCommandRegistry');
const buttonEngine = require('../lib/buttonEngine');
const formatter = require('../lib/mayaFormatter');
const help = require('../commands/help');

const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
const entries = registry.list();

test('B/sweep: every list() entry has a real non-empty descBengali', () => {
    assert.ok(entries.length > 200, 'registry list should be large, got ' + entries.length);
    const bad = [];
    for (const e of entries) {
        const d = String(e.descBengali || '');
        const bare = String(e.name || '').replace(/^\./, '');
        if (!d.trim()) bad.push(e.name + ': empty');
        else if (/^কমান্ড:/.test(d)) bad.push(e.name + ': fabricated "কমান্ড:"');
        else if (d === bare || d === e.name) bad.push(e.name + ': desc equals own name');
    }
    assert.deepEqual(bad, [], 'entries with bad descs:\n' + bad.slice(0, 20).join('\n'));
});

test('B/sweep: source === "generated" count is 0 (FALLBACK_META covers all)', () => {
    const gen = entries.filter((e) => e.source === 'generated');
    assert.equal(gen.length, 0, 'generated entries remain: ' + gen.map((e) => e.name).join(', '));
});

test('B/sweep: FALLBACK_META values are real Bengali, <=40 chars, never the name', () => {
    const keys = Object.keys(FALLBACK_META);
    assert.ok(keys.length >= 250, 'FALLBACK_META should cover the catalog, got ' + keys.length);
    const bad = [];
    for (const [key, v] of Object.entries(FALLBACK_META)) {
        const d = String(v.descBengali || '');
        if (!d.trim()) bad.push(key + ': empty');
        else if (!/[\u0980-\u09FF]/.test(d)) bad.push(key + ': no Bengali');
        else if ([...d].length > 40) bad.push(key + ': ' + [...d].length + ' chars');
        else if (/^কমান্ড:/.test(d)) bad.push(key + ': fabricated');
        else if (d === key || d === '.' + key) bad.push(key + ': desc equals name');
    }
    assert.deepEqual(bad, [], 'bad FALLBACK_META values:\n' + bad.slice(0, 20).join('\n'));
});

test('B/sweep: static MENU_CATEGORIES descs are non-empty', () => {
    const cats = help.MENU_CATEGORIES;
    assert.ok(cats, 'MENU_CATEGORIES exported');
    const bad = [];
    for (const [key, cat] of Object.entries(cats)) {
        if (!Array.isArray(cat.commands)) continue;
        for (const item of cat.commands) {
            if (!String(item.desc || '').trim()) bad.push(key + '/' + item.cmd + ': empty desc');
            else if (/^কমান্ড:/.test(item.desc)) bad.push(key + '/' + item.cmd + ': fabricated');
        }
    }
    assert.deepEqual(bad, [], 'bad static descs:\n' + bad.join('\n'));
});

test('B/guard: isFakeDesc (buttonEngine + formatter agree)', () => {
    const cases = [
        ['', '.ping', true],
        [null, '.ping', true],
        ['কমান্ড: ping', '.ping', true],
        ['কমান্ড: approve-all', '.approve-all', true],
        ['ping', '.ping', true],
        ['.ping', '.ping', true],
        ['বটের গতি মাপো', '.ping', false],
        ['মায়া AI-কে প্রশ্ন করো', '.ai', false]
    ];
    for (const [desc, cmd, want] of cases) {
        assert.equal(buttonEngine.isFakeDesc(desc, cmd), want, `buttonEngine(${JSON.stringify(desc)}, ${cmd})`);
        assert.equal(formatter.isFakeDesc(desc, cmd), want, `formatter(${JSON.stringify(desc)}, ${cmd})`);
    }
});

test('B/guard: buildCommandSection renders fake descs as bare `.cmd`', () => {
    const sec = buttonEngine.buildCommandSection('TEST', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' },
        { cmd: 'apk', desc: 'কমান্ড: apk' },
        { cmd: 'uptime', desc: 'uptime' },
        { cmd: 'stats', desc: '' }
    ], 1, '.');
    const lines = sec.text.split('\n');
    assert.ok(lines[1].includes('*01* ▸ .ping — _বটের গতি মাপো_'), 'real desc kept: ' + lines[1]);
    assert.ok(lines[2].includes('.apk') && !lines[2].includes('কমান্ড:'), 'fabricated desc dropped: ' + lines[2]);
    assert.ok(lines[3].includes('.uptime') && !lines[3].includes(' — '), 'own-name desc dropped: ' + lines[3]);
    assert.ok(lines[4].includes('.stats') && !lines[4].includes(' — '), 'empty desc bare: ' + lines[4]);
    assert.ok(!sec.text.includes('`'), 'v5.0 zero-backtick');
});

test('B/guard: formatter.commandList renders fake descs as bare `.cmd`', () => {
    const out = formatter.commandList([
        { cmd: '.ping', desc: 'বটের গতি মাপো' },
        { cmd: '.apk', desc: 'কমান্ড: apk' },
        { cmd: '.stats', desc: '' }
    ]);
    assert.ok(out.includes('`.ping` — বটের গতি মাপো'), 'real desc kept');
    assert.ok(!out.includes('কমান্ড:'), 'no fabricated desc in output: ' + out);
    assert.ok(out.includes('• `.apk`'), 'fake desc renders bare');
});

test('B/full-index: joined menu text over the whole registry has no "কমান্ড:"', () => {
    // Every list() entry rendered the way the dynamic section renders it.
    const sec = buttonEngine.buildCommandSection('✨ নতুন কমান্ড',
        entries.map((e) => ({ cmd: String(e.name || '').replace(/^\./, ''), desc: e.descBengali || '' })),
        1, '.');
    assert.ok(!sec.text.includes('কমান্ড:'), 'full-index text must not contain "কমান্ড:"');
});

test('B/numbers: string-branch numbers run sequential 01..N', () => {
    // Object-branch numbering lands with issue C; the string branch
    // already numbers, and the sequence must be gapless here.
    // (C changed the token from `01.` to `01` — no trailing dot.)
    const sec = buttonEngine.buildCommandSection('TEST',
        entries.map((e) => String(e.name || '').replace(/^\./, '')),
        1, '.');
    const nums = [...sec.text.matchAll(/\*(\d{2,3})\*/g)].map((m) => Number(m[1]));
    assert.equal(nums.length, entries.length, 'one number per entry');
    assert.equal(nums[0], 1);
    assert.equal(nums[nums.length - 1], entries.length);
    for (let i = 0; i < nums.length; i++) assert.equal(nums[i], i + 1, 'gap at index ' + i);
});
