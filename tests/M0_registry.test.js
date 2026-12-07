// ─────────────────────────────────────────────────────────────────────────────
// Mega-menu M0 — mayaCommandRegistry tests (plan §4.2 / §5 M0 row).
//
// Plain node:test + node:assert/strict. Tests run against a SMALL TEMP
// FIXTURE directory (created under os.tmpdir, removed afterwards) — never
// against the live commands/ dir, so adding/removing real command files
// cannot break this file. The static export-shape probe is also checked
// against the real repo's 6 known-broken files by PATH only (read-only);
// if those files are fixed in a later batch, the expectations here must be
// updated with them (the test names say so).
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const {
    CATEGORIES,
    CATEGORY_TITLES,
    createRegistry,
    _internals
} = require('../lib/mayaCommandRegistry');

const { extractMeta, probeExportShape } = _internals;

// --- Fixture helpers -------------------------------------------------------

function makeFixture(files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm0-registry-'));
    for (const [name, src] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, name), src);
    }
    return dir;
}

function rmFixture(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
}

const PING_SRC = `'use strict';
async function pingCommand(sock, chatId, message) { return 'pong'; }
module.exports = pingCommand;
module.exports.meta = {
    name: '.ping',
    aliases: ['.p'],
    category: 'core',
    descBengali: 'বটের গতি মাপো',
    usage: '.ping',
    perm: 'any'
};
`;

const JOKE_SRC = `'use strict';
async function jokeCommand(sock, chatId, message) { return 'joke'; }
module.exports = jokeCommand;
module.exports.meta = { name: '.joke', category: 'games', descBengali: 'জোকস শোনো' };
`;

const BROKEN_SRC = `'use strict';
// Helpers only — no *Command / execute / run export (like groupmanage.js).
function setGroupDescription() {}
function setGroupName() {}
module.exports = { setGroupDescription, setGroupName };
`;

const PLUGIN_STYLE_SRC = `'use strict';
// Plugin-style export (like removebg.js) — execMod never reads \`exec\`.
module.exports = { name: 'removebg', alias: ['rmbg'], category: 'general', desc: 'x', async exec() {} };
`;

const NO_META_SRC = `'use strict';
async function weatherCommand(sock, chatId, message) { return 'sunny'; }
module.exports = weatherCommand;
`;

// --- T1: scan a fixture dir — meta wins, fallback/generated fills the rest ---

test('T1: scanCommands builds entries from meta, fallback and generated defaults', () => {
    const dir = makeFixture({
        'ping.js': PING_SRC,
        'joke.js': JOKE_SRC,
        'zznew.js': NO_META_SRC,
        '_ignored.js': PING_SRC
    });
    try {
        const reg = createRegistry();
        const report = reg.scanCommands(dir);
        assert.equal(report.scanned, 3, 'underscore-prefixed file must not be scanned');
        assert.equal(report.added, 3);
        assert.equal(report.conflicts.length, 0);

        const ping = reg.get('.ping');
        assert.ok(ping);
        assert.equal(ping.source, 'meta');
        assert.deepEqual(ping.aliases, ['.p']);
        assert.equal(ping.category, 'core');
        assert.equal(ping.descBengali, 'বটের গতি মাপো');
        assert.equal(ping.resolvable, true);

        const joke = reg.get('.joke');
        assert.equal(joke.source, 'meta');
        assert.equal(joke.category, 'games');

        // No meta + no fallback entry for a fixture name => generated default.
        const zznew = reg.get('.zznew');
        assert.ok(zznew);
        assert.equal(zznew.source, 'generated');
        assert.equal(zznew.category, 'tools');
        assert.equal(zznew.resolvable, true);

        // Alias resolution works.
        assert.equal(reg.get('.p').name, '.ping');
        assert.equal(reg.get('.unknown'), null);
    } finally {
        rmFixture(dir);
    }
});

// --- T2: duplicate name / alias detection (report, never silent overwrite) ---

test('T2: duplicate name and alias collisions are reported, first entry wins', () => {
    const dir = makeFixture({
        'ping.js': PING_SRC,
        // 'z*' names sort AFTER ping.js, so ping.js wins the collisions.
        'zother.js': `'use strict';
async function otherCommand() {}
module.exports = otherCommand;
module.exports.meta = { name: '.ping', category: 'core', descBengali: 'নকল পিং' };
`,
        'zclash.js': `'use strict';
async function clashCommand() {}
module.exports = clashCommand;
module.exports.meta = { name: '.clash', aliases: ['.p'], category: 'core', descBengali: 'অ্যালিয়াস সংঘর্ষ' };
`
    });
    try {
        const reg = createRegistry();
        const report = reg.scanCommands(dir);
        assert.equal(report.added, 1);
        assert.equal(report.conflicts.length, 2);
        assert.ok(report.conflicts.some((c) => c.type === 'duplicate-name' && c.name === '.ping'));
        assert.ok(report.conflicts.some((c) => c.type === 'alias-collision' && c.name === '.p'));
        // First entry still intact.
        assert.equal(reg.get('.ping').descBengali, 'বটের গতি মাপো');
        assert.equal(reg.get('.clash'), null);
    } finally {
        rmFixture(dir);
    }
});

// --- T3: export-shape probe — helpers-only and plugin-style are broken ---

test('T3: probeExportShape flags helpers-only and plugin-style exports as broken', () => {
    const broken = probeExportShape(BROKEN_SRC, 'groupmanage');
    assert.equal(broken.resolvable, false);
    const plugin = probeExportShape(PLUGIN_STYLE_SRC, 'removebg');
    assert.equal(plugin.resolvable, false);
    assert.match(plugin.reason, /exec/);
    assert.equal(probeExportShape(PING_SRC, 'ping').resolvable, true);
    assert.equal(probeExportShape(JOKE_SRC, 'joke').resolvable, true);
    // Object export with a *Command key resolves (chatbot.js shape).
    const obj = probeExportShape(
        `'use strict';\nmodule.exports = { handleChatbotCommand, handleRoleCommand };`,
        'chatbot'
    );
    assert.equal(obj.resolvable, true);
});

// --- T4: broken entries are recorded but excluded from menu/search ---------

test('T4: broken files stay in the registry (flagged) but never reach list/search', () => {
    const dir = makeFixture({ 'groupmanage.js': BROKEN_SRC, 'ping.js': PING_SRC });
    try {
        const reg = createRegistry();
        reg.scanCommands(dir);
        assert.equal(reg.listAll().length, 2);
        assert.equal(reg.broken().length, 1);
        assert.equal(reg.broken()[0].name, '.groupmanage');
        assert.equal(reg.list().length, 1);
        assert.equal(reg.get('.groupmanage'), null, 'get() hides broken by default');
        assert.equal(reg.get('.groupmanage', { includeBroken: true }).name, '.groupmanage');
        assert.deepEqual(reg.searchRegistry('group'), []);
    } finally {
        rmFixture(dir);
    }
});

// --- T5: searchRegistry — name + alias + desc + category, max 8 -----------

test('T5: searchRegistry matches name/alias/desc/category and caps at 8', () => {
    const reg = createRegistry();
    reg.add({ name: '.ping', category: 'core', descBengali: 'বটের গতি মাপো', aliases: ['.p'] });
    reg.add({ name: '.joke', category: 'games', descBengali: 'জোকস শোনো' });
    reg.add({ name: '.meme', category: 'games', descBengali: 'মজার মিম পাঠাও' });
    reg.add({ name: '.weather', category: 'search', descBengali: 'আবহাওয়া জানো' });

    assert.deepEqual(reg.searchRegistry('ping').map((e) => e.name), ['.ping']);
    assert.deepEqual(reg.searchRegistry('p').map((e) => e.name), [], 'query < 2 chars returns []');
    assert.deepEqual(reg.searchRegistry('.p').map((e) => e.name), ['.ping'], 'alias search');
    assert.deepEqual(reg.searchRegistry('জোকস').map((e) => e.name), ['.joke'], 'Bengali desc search');
    assert.deepEqual(
        reg.searchRegistry('games').map((e) => e.name),
        ['.joke', '.meme'],
        'category search'
    );

    // Cap: 10 matching entries => at most 8 returned.
    for (let i = 0; i < 10; i++) {
        reg.add({ name: `.cap${i}`, category: 'tools', descBengali: 'ক্যাপ টেস্ট' });
    }
    assert.equal(reg.searchRegistry('ক্যাপ').length, 8);
});

// --- T6: commandsByCategory — exactly the 12 plan categories -------------

test('T6: commandsByCategory groups live entries under the 12 plan categories', () => {
    const reg = createRegistry();
    reg.add({ name: '.ping', category: 'core', descBengali: 'x' });
    reg.add({ name: '.kick', category: 'group', descBengali: 'x' });
    reg.add({ name: '.joke', category: 'games', descBengali: 'x' });
    reg.add({ name: '.weird', category: 'not-a-category', descBengali: 'x' });

    const byCat = reg.commandsByCategory();
    assert.deepEqual(Object.keys(byCat).sort(), [...CATEGORIES].sort());
    assert.equal(CATEGORIES.length, 12);
    for (const c of CATEGORIES) assert.equal(typeof CATEGORY_TITLES[c], 'string');
    assert.deepEqual(byCat.core.map((e) => e.name), ['.ping']);
    assert.deepEqual(byCat.group.map((e) => e.name), ['.kick']);
    assert.deepEqual(byCat.games.map((e) => e.name), ['.joke']);
    assert.deepEqual(byCat.tools.map((e) => e.name), ['.weird'], 'unknown category falls back to tools');
    assert.deepEqual(byCat.anime, []);
});

// --- T7: manual add() — invalid names and perms are rejected safely ------

test('T7: add() rejects invalid names, normalises bad perm/category without throwing', () => {
    const reg = createRegistry();
    const bad = reg.add({ name: 'ping', category: 'core', descBengali: 'x' });
    assert.equal(bad.ok, true, 'bare name without dot is normalised to .ping');
    assert.equal(bad.entry.name, '.ping');

    const noName = reg.add({ category: 'core' });
    assert.equal(noName.ok, false);

    const badPerm = reg.add({ name: '.own', category: 'owner', perm: 'superuser', descBengali: 'x' });
    assert.equal(badPerm.ok, true);
    assert.equal(badPerm.entry.perm, 'any');
    assert.ok(reg.warnings.some((w) => w.name === '.own'));

    const dup = reg.add({ name: '.ping', category: 'core', descBengali: 'y' });
    assert.equal(dup.ok, false);
    assert.equal(dup.conflict.type, 'duplicate-name');
});

// --- T8: extractMeta — no meta block, broken meta literal -----------------

test('T8: extractMeta returns null for missing/broken meta, never throws', () => {
    assert.equal(extractMeta(NO_META_SRC).meta, null);
    const broken = extractMeta(`'use strict';\nmodule.exports.meta = { name: '.x', `);
    assert.equal(broken.meta, null);
    assert.ok(broken.error);
    const ok = extractMeta(PING_SRC);
    assert.equal(ok.meta.name, '.ping');
    assert.deepEqual(ok.meta.aliases, ['.p']);
});

// --- T9: the real repo's 3 known-broken files still probe as broken -------
// NOTE (M0 audit): if a later batch FIXES one of these files, update this
// test with it — a failure here means the file changed, not that the probe
// broke. Read-only: only the file text is read.
// M3b (2026-11-30): removebg.js FIXED (plugin-style {exec} -> function
// export) — removed from brokenFiles, added to the resolvable spot-check.
// HF5 (Step 1 hotfix, 2026-11-30): hangman.js + trivia.js FIXED (live
// commands now) — removed from brokenFiles, added to the spot-check.
test('T9: real repo — groupmanage/topmembers/viewOnceVault probe broken', () => {
    const commandsDir = path.join(__dirname, '..', 'commands');
    const brokenFiles = ['groupmanage', 'topmembers', 'viewOnceVault'];
    for (const base of brokenFiles) {
        const src = fs.readFileSync(path.join(commandsDir, base + '.js'), 'utf8');
        const probe = probeExportShape(src, base.toLowerCase());
        assert.equal(probe.resolvable, false, base + '.js should still probe as unresolvable: ' + probe.reason);
    }
    // Spot-check live files still probe as resolvable.
    for (const base of ['ping', 'play', 'help', 'sticker', 'chatbot', 'removebg', 'rmbg', 'nobg', 'hangman', 'trivia']) {
        const src = fs.readFileSync(path.join(commandsDir, base + '.js'), 'utf8');
        assert.equal(probeExportShape(src, base).resolvable, true, base + '.js should probe as resolvable');
    }
});
