'use strict';
/**
 * Maya Stage 3 Phase A (A4) — mayaPlugins + main.js wiring টেস্ট।
 *
 * যাচাই (plan §6 A4):
 *  - manifest schema যাচাই (valid পাস, ভাঙা ফেল)
 *  - ভাঙা manifest -> skip (কখনো crash নয়)
 *  - enabled:false -> লোড নয়
 *  - fingerprint mismatch -> skip
 *  - data/plugins/ অনুপস্থিত -> no-op
 *  - containment (plugin data dir root-এর বাইরে যেতে পারে না)
 *  - mock প্লাগইন দিয়ে main.js wiring-এর আচরণ (S4/S6 প্যাটার্ন:
 *    main.js থেকে আসল refreshAutoDiscovery / plugin-exec ব্লক /
 *    getRouterDiagnostics brace-matching দিয়ে তুলে VM-এ চালানো —
 *    main.js সরাসরি require করা যায় না, boot side-effect আছে):
 *    throwing প্লাগইনে হোস্ট বাঁচে + 3 বারে auto-disable।
 *
 * Temp-dir isolation — S6 প্যাটার্ন: validateManifest-এর ডিফল্ট data root
 * process.cwd() থেকে বানায়, তাই require-এর আগেই chdir করতে হয়; after()
 * হুকে cwd আগে repo root-এ ফিরিয়ে তারপর TMP মোছা হয় (cwd মুছে ফেললে
 * node:test রানার hang হয়)।
 *
 * Run: node tests/A4_maya_plugins.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');

const WORK = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');

// S6 pattern: TMP-তে chdir (validateManifest ডিফল্ট data root = cwd-ভিত্তিক)।
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-a4-'));
process.chdir(TMP);

after(() => {
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

const mayaPlugins = require(path.join(WORK, 'lib', 'mayaPlugins'));
const boundary = require(path.join(WORK, 'lib', 'mayaErrorBoundary'));

// S4-এর extractFn (brace-matching): main.js থেকে একটি ফাংশন তোলা।
function extractFn(src, name) {
    const re = new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`);
    const m = re.exec(src);
    assert.ok(m, `function ${name} not found in main.js`);
    let i = src.indexOf('(', m.index);
    let depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '(') depth += 1;
        else if (src[i] === ')') { depth -= 1; if (depth === 0) break; }
    }
    i = src.indexOf('{', i);
    const start = m.index;
    depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') { depth -= 1; if (depth === 0) break; }
    }
    return src.slice(start, i + 1);
}

// main.js-এর plugin-exec ব্লক তোলা: `const pluginName = ...` থেকে
// `if (pluginName && loadedPlugins.has(pluginName)) { ... }`-এর শেষ পর্যন্ত।
function extractPluginExecBlock(src) {
    const start = src.indexOf('const pluginName = pluginAliasMap.get(base);');
    assert.ok(start >= 0, 'plugin exec block not found in main.js');
    const ifIdx = src.indexOf('if (pluginName && loadedPlugins.has(pluginName))', start);
    assert.ok(ifIdx > start, 'plugin exec if not found in main.js');
    let i = src.indexOf('{', ifIdx);
    let depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') { depth -= 1; if (depth === 0) break; }
    }
    return src.slice(start, i + 1);
}

function mkTmpDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeManifest(dataDir, name, manifest) {
    const dir = path.join(dataDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(manifest, null, 2));
    return dir;
}

function writeCodeFile(codeDir, name, body) {
    fs.mkdirSync(codeDir, { recursive: true });
    const file = path.join(codeDir, `${name}.js`);
    fs.writeFileSync(file, body);
    return file;
}

const VALID_MANIFEST = (over = {}) => ({
    name: 'boom', version: '1.2.3', skills: ['greet'], tools: ['send'], enabled: true, ...over
});

// ---------------------------------------------------------------- pure: schema
test('manifest schema: valid পাস করে (ডিফল্ট: skills/tools [], enabled true)', () => {
    const dataDir = mkTmpDir('maya-a4-manifest-');
    try {
        writeManifest(dataDir, 'boom', { name: 'boom', version: '1.2.3' });
        const r = mayaPlugins.validateManifest('boom', { dataDir });
        assert.equal(r.ok, true);
        assert.equal(r.manifest.name, 'boom');
        assert.equal(r.manifest.version, '1.2.3');
        assert.deepEqual(r.manifest.skills, []);
        assert.deepEqual(r.manifest.tools, []);
        assert.equal(r.manifest.enabled, true);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('manifest schema: ভাঙা manifest ফেল করে — কখনো throw নয়', () => {
    const dataDir = mkTmpDir('maya-a4-broken-');
    try {
        // ভাঙা JSON
        const badJsonDir = path.join(dataDir, 'badjson');
        fs.mkdirSync(badJsonDir, { recursive: true });
        fs.writeFileSync(path.join(badJsonDir, 'plugin.json'), '{not json');
        assert.equal(mayaPlugins.validateManifest('badjson', { dataDir }).ok, false);

        // নাম অনুপস্থিত / অমিল / খারাপ সংস্করণ
        writeManifest(dataDir, 'noname', { version: '1.0.0' });
        assert.match(mayaPlugins.validateManifest('noname', { dataDir }).error, /name/);
        writeManifest(dataDir, 'mismatch', { name: 'other', version: '1.0.0' });
        assert.match(mayaPlugins.validateManifest('mismatch', { dataDir }).error, /mismatch/);
        writeManifest(dataDir, 'badver', { name: 'badver', version: '1.2' });
        assert.match(mayaPlugins.validateManifest('badver', { dataDir }).error, /version/);
        writeManifest(dataDir, 'badskills', { name: 'badskills', version: '1.0.0', skills: 'greet' });
        assert.match(mayaPlugins.validateManifest('badskills', { dataDir }).error, /skills/);
        writeManifest(dataDir, 'badtools', { name: 'badtools', version: '1.0.0', tools: [1] });
        assert.match(mayaPlugins.validateManifest('badtools', { dataDir }).error, /tools/);
        writeManifest(dataDir, 'badenabled', { name: 'badenabled', version: '1.0.0', enabled: 'yes' });
        assert.match(mayaPlugins.validateManifest('badenabled', { dataDir }).error, /enabled/);
        writeManifest(dataDir, 'baddatadir', { name: 'baddatadir', version: '1.0.0', dataDir: '../escape' });
        assert.match(mayaPlugins.validateManifest('baddatadir', { dataDir }).error, /dataDir/);

        // অনুপস্থিত manifest
        const r = mayaPlugins.validateManifest('ghost', { dataDir });
        assert.equal(r.ok, false);
        assert.match(r.error, /manifest missing/);

        // অবৈধ নামে throw নয়
        assert.equal(mayaPlugins.validateManifest('../evil', { dataDir }).ok, false);
        assert.equal(mayaPlugins.validateManifest('', { dataDir }).ok, false);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('enabled:false -> validate ok কিন্তু scanPlugins-এ লোড নয়', () => {
    const codeDir = mkTmpDir('maya-a4-off-code-');
    const dataDir = mkTmpDir('maya-a4-off-data-');
    try {
        writeCodeFile(codeDir, 'off', `module.exports = { name: 'off', execute: async () => 'x' };\n`);
        writeManifest(dataDir, 'off', { name: 'off', version: '0.1.0', enabled: false });
        const v = mayaPlugins.validateManifest('off', { dataDir });
        assert.equal(v.ok, true);
        assert.equal(v.manifest.enabled, false);
        const scan = mayaPlugins.scanPlugins({ codeDir, dataDir });
        assert.deepEqual(scan.valid, []);
        assert.equal(scan.skipped.length, 1);
        assert.equal(scan.skipped[0].name, 'off');
        assert.match(scan.skipped[0].reason, /disabled/);
    } finally {
        fs.rmSync(codeDir, { recursive: true, force: true });
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('fingerprint: মিললে পাস, অমিলে skip; sha256 ছাড়া codePath না দিলে যাচাই হয় না', () => {
    const codeDir = mkTmpDir('maya-a4-fp-code-');
    const dataDir = mkTmpDir('maya-a4-fp-data-');
    try {
        const codeFile = writeCodeFile(codeDir, 'fp', `module.exports = { name: 'fp' };\n`);
        const expected = crypto.createHash('sha256').update(fs.readFileSync(codeFile)).digest('hex');
        assert.equal(mayaPlugins.fingerprintFile(codeFile), expected);
        assert.match(expected, /^[0-9a-f]{64}$/);
        assert.equal(mayaPlugins.fingerprintFile(path.join(codeDir, 'nope.js')), null);

        writeManifest(dataDir, 'fp', { name: 'fp', version: '1.0.0', sha256: expected });
        assert.equal(mayaPlugins.validateManifest('fp', { codePath: codeFile, dataDir }).ok, true);

        writeManifest(dataDir, 'fp', { name: 'fp', version: '1.0.0', sha256: '0'.repeat(64) });
        const bad = mayaPlugins.validateManifest('fp', { codePath: codeFile, dataDir });
        assert.equal(bad.ok, false);
        assert.match(bad.error, /fingerprint mismatch/);

        writeManifest(dataDir, 'fp', { name: 'fp', version: '1.0.0', sha256: expected });
        const noCode = mayaPlugins.validateManifest('fp', { dataDir });
        assert.equal(noCode.ok, false);
        assert.match(noCode.error, /fingerprint cannot be verified/);
    } finally {
        fs.rmSync(codeDir, { recursive: true, force: true });
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('scanPlugins: code dir অনুপস্থিত -> no-op, কখনো crash নয়; manifest-ছাড়া প্লাগইন skip + ফাইল অক্ষত (Q4)', () => {
    const missing = mayaPlugins.scanPlugins({ codeDir: path.join(os.tmpdir(), 'maya-a4-does-not-exist') });
    assert.deepEqual(missing, { valid: [], skipped: [] });

    const codeDir = mkTmpDir('maya-a4-ghost-code-');
    const dataDir = mkTmpDir('maya-a4-ghost-data-');
    try {
        const ghostFile = writeCodeFile(codeDir, 'ghost', `module.exports = { name: 'ghost', execute: async () => 'x' };\n`);
        const scan = mayaPlugins.scanPlugins({ codeDir, dataDir });
        assert.deepEqual(scan.valid, []);
        assert.equal(scan.skipped.length, 1);
        assert.equal(scan.skipped[0].name, 'ghost');
        assert.match(scan.skipped[0].reason, /manifest missing/);
        // Q4: skip করা ফাইল ডিস্কে যেমন ছিল তেমনই থাকে — মুছবে না।
        assert.ok(fs.existsSync(ghostFile));
        assert.match(fs.readFileSync(ghostFile, 'utf8'), /ghost/);
    } finally {
        fs.rmSync(codeDir, { recursive: true, force: true });
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('containment: plugin data dir root-এর বাইরে যেতে পারে না', () => {
    const root = mkTmpDir('maya-a4-root-');
    try {
        const dir = mayaPlugins.getPluginDataDir('ok-name', { dataDir: root });
        assert.equal(dir, path.join(root, 'ok-name'));
        assert.ok(dir.startsWith(root + path.sep));
        assert.throws(() => mayaPlugins.getPluginDataDir('../evil', { dataDir: root }), /invalid plugin name/);
        assert.throws(() => mayaPlugins.getPluginDataDir('a/b', { dataDir: root }), /invalid plugin name/);
        assert.throws(() => mayaPlugins.getPluginDataDir('', { dataDir: root }), /invalid plugin name/);
        assert.throws(() => mayaPlugins.getPluginDataDir('UPPER NAME!', { dataDir: root }), /invalid plugin name/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------- vm: wiring
test('main.js wiring আছে: safeRequire + validateManifest + runIsolated + diagnostics ফিল্ড', () => {
    assert.match(MAIN_SRC, /safeRequire\('\.\/lib\/mayaPlugins', null/);
    assert.match(MAIN_SRC, /safeRequire\('\.\/lib\/mayaErrorBoundary', null/);
    assert.match(MAIN_SRC, /mayaPluginsMod\.validateManifest\(name/);
    assert.match(MAIN_SRC, /mayaErrorBoundaryMod\.runIsolated\(/);
    assert.match(MAIN_SRC, /loadedPlugins\.delete\(pluginName\)/);
    assert.match(MAIN_SRC, /routerCommands: 0/);
    assert.match(MAIN_SRC, /pluginFailures/);
    // .plugins কমান্ড অপরিবর্তিত (auto-disable loadedPlugins.delete দিয়েই হয়)।
    assert.match(MAIN_SRC, /if \(base === '\.plugins'\)/);
});

test('VM: refreshAutoDiscovery — valid লোড, manifest-ছাড়া/disabled skip (Q4: ফাইল অক্ষত), ledger-এ গোনা', () => {
    boundary.resetForTests();
    const codeDir = path.join(TMP, 'plugins');
    const dataDir = path.join(TMP, 'data', 'plugins');
    const commandsDir = path.join(TMP, 'commands');
    fs.mkdirSync(commandsDir, { recursive: true });
    writeCodeFile(codeDir, 'boom', `module.exports = { name: 'boom', execute: async () => 'boom-ok' };\n`);
    writeCodeFile(codeDir, 'ghost', `module.exports = { name: 'ghost', execute: async () => 'ghost-ok' };\n`);
    writeCodeFile(codeDir, 'off', `module.exports = { name: 'off', execute: async () => 'off-ok' };\n`);
    writeManifest(dataDir, 'boom', VALID_MANIFEST());
    writeManifest(dataDir, 'off', { name: 'off', version: '0.1.0', enabled: false });

    const sb = {
        console, process, fs, path, require, setTimeout, clearTimeout,
        PLUGINS_DIR: codeDir, COMMANDS_DIR: commandsDir,
        loadedPlugins: new Map(), pluginAliasMap: new Map(), discoveredCommands: new Set(),
        mayaPluginsMod: mayaPlugins, mayaErrorBoundaryMod: boundary
    };
    vm.createContext(sb);
    vm.runInContext(`${extractFn(MAIN_SRC, 'refreshAutoDiscovery')}\nthis.__refresh = refreshAutoDiscovery;`, sb);
    const result = sb.__refresh();
    assert.equal(result.plugins, 1);
    assert.equal(sb.loadedPlugins.has('boom'), true);
    assert.equal(sb.loadedPlugins.has('ghost'), false);
    assert.equal(sb.loadedPlugins.has('off'), false);
    assert.equal(sb.pluginAliasMap.get('.boom'), 'boom');
    // Q4: manifest-ছাড়া ghost ফাইল ডিস্কে অক্ষত — মোছা হয়নি।
    assert.ok(fs.existsSync(path.join(codeDir, 'ghost.js')));
    // manifest ব্যর্থতা ledger-এ গোনা; disabled (off) ব্যর্থতা নয় — ledger-এ নেই।
    const ledger = boundary.getFailureLedger();
    assert.equal(ledger.ghost.count, 1);
    assert.match(ledger.ghost.lastError, /manifest/);
    assert.equal(ledger.off, undefined);
});

test('VM: throwing প্লাগইন হোস্ট মারে না; 3 বারে auto-disable + ledger 3; 4th কলে আর চলে না', async () => {
    boundary.resetForTests();
    const throwing = { name: 'boom', execute: async () => { throw new Error('kaboom'); } };
    const good = { name: 'good', execute: async () => 'done' };
    const loadedPlugins = new Map([['boom', throwing], ['good', good]]);
    const pluginAliasMap = new Map([['.boom', 'boom'], ['.good', 'good']]);
    const sent = [];
    const sb = {
        console, setTimeout, clearTimeout,
        loadedPlugins, pluginAliasMap,
        mayaErrorBoundaryMod: boundary,
        NORMAL_JOB_TIMEOUT_MS: 60 * 1000,
        PLUGIN_BOUNDARY_TIMEOUT_MS: 30 * 1000,
        requireOwner: async () => true,
        safeSend: async () => { sent.push(1); },
        buttonEngine: null, settings: {},
        sock: {}, chatId: 'test@s.whatsapp.net', message: {}, args: '',
        senderId: '1@s.whatsapp.net', isVerifiedOwner: true, isSuper: false
    };
    vm.createContext(sb);
    const block = extractPluginExecBlock(MAIN_SRC);
    vm.runInContext(
        `${extractFn(MAIN_SRC, 'withTimeout')}\nasync function __execSite(base) {\n${block}\n}\nthis.__execSite = __execSite;`,
        sb
    );

    // success প্লাগইন: একবার চললে loaded থাকে, ledger-এ আসে না।
    await sb.__execSite('.good');
    assert.equal(loadedPlugins.has('good'), true);
    assert.equal(boundary.getFailureLedger().good, undefined);

    // throwing প্লাগইন: 3 বার চললেও হোস্ট বাঁচে (কোনো throw বাইরে আসে না)।
    await sb.__execSite('.boom');
    assert.equal(loadedPlugins.has('boom'), true);
    assert.equal(boundary.isDisabled('boom'), false);
    await sb.__execSite('.boom');
    assert.equal(loadedPlugins.has('boom'), true);
    assert.equal(boundary.isDisabled('boom'), false);
    await sb.__execSite('.boom');
    assert.equal(boundary.isDisabled('boom'), true);
    assert.equal(boundary.getFailureLedger().boom.count, 3);
    assert.equal(boundary.getFailureLedger().boom.lastError, 'kaboom');
    // 3rd failure-এ loadedPlugins থেকে মুছে গেছে — .plugins-এ আর দেখাবে না।
    assert.equal(loadedPlugins.has('boom'), false);
    // 4th কল: alias থাকলেও loadedPlugins-এ নেই বলে আর execute হয় না (ledger 3-ই থাকে)।
    await sb.__execSite('.boom');
    assert.equal(boundary.getFailureLedger().boom.count, 3);
    // ব্যর্থ প্লাগইন চ্যাটে কিছু পাঠায়নি — শুধু লগ হয়েছে।
    assert.equal(sent.length, 0);
});

test('VM: getRouterDiagnostics — additive ফিল্ড (profile / routerCommands: 0 / pluginFailures), পুরোনো ফিল্ড অক্ষত', () => {
    boundary.resetForTests();
    boundary.recordFailure('diag-plug', new Error('diag-err'));
    const sb = {
        console,
        BOT_VERSION: '9.9.9-test', botPublicMode: true, maintenanceMode: false,
        routerPrefs: { theme: 'dark' },
        discoveredCommands: new Set(['ping']), loadedPlugins: new Map(), brokenModules: new Map(),
        cmdCache: new Map(), activeHeavyJobs: 0, cmdTelemetry: {},
        getGlobalGroupModeFor: () => 'cmd', TENANT_STATE_OK: false,
        mayaProfileMod: null, mayaErrorBoundaryMod: boundary
    };
    vm.createContext(sb);
    vm.runInContext(`${extractFn(MAIN_SRC, 'getRouterDiagnostics')}\nthis.__diag = getRouterDiagnostics;`, sb);
    const d = sb.__diag(null);
    assert.equal(d.routerCommands, 0);
    assert.equal(d.pluginFailures['diag-plug'].count, 1);
    assert.equal(d.pluginFailures['diag-plug'].lastError, 'diag-err');
    assert.ok('profile' in d);
    // পুরোনো ফিল্ড অক্ষত।
    assert.equal(d.version, '9.9.9-test');
    assert.equal(d.publicMode, true);
    assert.equal(d.discoveredCommands, 1);
    assert.equal(d.loadedPlugins, 0);
    assert.equal(d.theme, 'dark');
});
