'use strict';
/**
 * Maya Stage 1 S4 — tenantStateStore wiring + fail-closed group-mode fallback.
 *
 * (a) `.g off` kill-switch এখনো কাজ করে — নতুন delegation পথ দিয়ে
 *     (আসল lib/tenantStateStore + main.js থেকে VM-এ extract করা
 *     getEffectiveGroupMode / setGroupModeFor, Phase 2-এর 6a প্যাটার্নে;
 *     main.js সরাসরি require করা যায় না — boot side-effect আছে)।
 * (b) getEffectiveGroupMode 2-arg (sock, groupJid); কোনো 1-arg caller নেই
 *     (main.js, commands/chatbot.js, alive.js, help.js — source grep)।
 * (c) fail-closed: মডিউল লোড ব্যর্থ হলে বা store কল throw করলে legacy
 *     data/group_modes.json পথে পড়ে + LOUD warn; কখনো 'chat'/public ডিফল্ট নয়।
 * (d) legacy migration: data/group_modes.json → data/tenants/root/state.json
 *     (temp-dir isolation — এই ফাইল work/data/-তে কিছু লেখে না)।
 *
 * Run: node tests/S4_groupmode_failclosed.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const after = require('node:test').after;
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');

const WORK = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');
const CHATBOT_SRC = fs.readFileSync(path.join(WORK, 'commands', 'chatbot.js'), 'utf8');
const ALIVE_SRC = fs.readFileSync(path.join(WORK, 'commands', 'alive.js'), 'utf8');
const HELP_SRC = fs.readFileSync(path.join(WORK, 'commands', 'help.js'), 'utf8');

// Temp-dir isolation — store/tenantManager/settings সব data পথ
// process.cwd() থেকে বানায়, তাই require-এর আগেই chdir করতে হয়।
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s4-'));
process.chdir(TMP);
const store = require(path.join(WORK, 'lib/tenantStateStore'));

after(() => {
    // S6 pattern: cwd আগে repo root-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে
    // ফেললে node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

const FAKE_A = '19990000011';
const FAKE_B = '19990000012';
const ROOT_PHONE = '8801869332798';
const GID_OFF = '1111111111-111@g.us';
const GID_CHAT = '2222222222-222@g.us';
const GID_UNTRACKED = '3333333333-333@g.us';

function sockA() { return { user: { id: `${FAKE_A}:1@s.whatsapp.net` } }; }
function sockB() { return { user: { id: `${FAKE_B}:1@s.whatsapp.net` } }; }
function rootSock() { return { user: { id: `${ROOT_PHONE}@s.whatsapp.net` } }; }

function cleanTenantDirs() {
    for (const t of [FAKE_A, FAKE_B, 'root', 'unknown']) {
        try { fs.rmSync(path.join(TMP, 'data', 'tenants', t), { recursive: true, force: true }); } catch {}
    }
    try { fs.rmSync(path.join(TMP, 'data', 'group_modes.json'), { force: true }); } catch {}
    store._clearCacheForTests();
}

// main.js থেকে একটি ফাংশন brace-matching দিয়ে তোলা (Phase 2 6a প্যাটার্ন)।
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

// main.js-এর S4 group-mode ফাংশনগুলো VM-এ চালানো — নিয়ন্ত্রিত
// tenantStateStore / TENANT_STATE_OK / legacy state সহ।
function runMainGroupFns({ storeOverride, storeOk, legacy }) {
    const sb = {
        console,
        process,
        tenantStateStore: storeOverride,
        TENANT_STATE_OK: storeOk,
        groupModesState: legacy,
        GROUP_MODES_FILE: path.join(TMP, 'data', 'group_modes.json'),
        MAX_TRACKED_GROUPS: 120,
        fs,
        path
    };
    vm.createContext(sb);
    const src = [
        extractFn(MAIN_SRC, 'atomicWriteJson'),
        extractFn(MAIN_SRC, 'saveGroupModes'),
        extractFn(MAIN_SRC, 'getEffectiveGroupMode'),
        extractFn(MAIN_SRC, 'getGroupModeEntry'),
        extractFn(MAIN_SRC, 'listTrackedGroupModes'),
        extractFn(MAIN_SRC, 'getGlobalGroupModeFor'),
        extractFn(MAIN_SRC, 'setGroupModeFor'),
        extractFn(MAIN_SRC, 'setGlobalGroupModeFor')
    ].join('\n');
    vm.runInContext(
        `${src}\nthis.__fns = { getEffectiveGroupMode, getGroupModeEntry, listTrackedGroupModes, getGlobalGroupModeFor, setGroupModeFor, setGlobalGroupModeFor };`,
        sb
    );
    return sb.__fns;
}

// ---------------------------------------------------------------- (a)
test('(a) .g off kill-switch works through tenantStateStore delegation', () => {
    cleanTenantDirs();
    const legacy = { globalMode: 'cmd', groups: Object.create(null) };
    const fns = runMainGroupFns({ storeOverride: store, storeOk: true, legacy });

    // store-এ off সেট করলে delegation পথে 'off' ফেরে — kill-switch ব্লক করে।
    store.setGroupMode(sockA(), GID_OFF, 'off', 'Kill Test');
    assert.equal(fns.getEffectiveGroupMode(sockA(), GID_OFF), 'off');

    // chat মোডের গ্রুপ খোলা থাকে — off শুধু ওই গ্রুপেই প্রযোজ্য।
    store.setGroupMode(sockA(), GID_CHAT, 'chat', 'Chat Test');
    assert.equal(fns.getEffectiveGroupMode(sockA(), GID_CHAT), 'chat');

    // global off হলে untracked গ্রুপও off হয়।
    store.setGlobalGroupMode(sockA(), 'off');
    assert.equal(fns.getEffectiveGroupMode(sockA(), GID_UNTRACKED), 'off');
    store.setGlobalGroupMode(sockA(), 'cmd');

    // Cross-tenant isolation: B-এর কাছে একই গ্রুপ off নয়।
    assert.notEqual(fns.getEffectiveGroupMode(sockB(), GID_OFF), 'off');

    // null sock (null-safe diagnostics পথ) store-এর 'unknown' ডিফল্টে না
    // গিয়ে legacy পথে যায় — legacy-তে off থাকলে off-ই ফেরে।
    const legacyOff = { globalMode: 'cmd', groups: { [GID_OFF]: { mode: 'off', name: 'L', updatedAt: 1 } } };
    const fnsNull = runMainGroupFns({ storeOverride: store, storeOk: true, legacy: legacyOff });
    assert.equal(fnsNull.getEffectiveGroupMode(null, GID_OFF), 'off');
});

test('(a2) .g write dual-writes: store + legacy group_modes.json mirror', () => {
    cleanTenantDirs();
    const legacy = { globalMode: 'cmd', groups: Object.create(null) };
    const fns = runMainGroupFns({ storeOverride: store, storeOk: true, legacy });

    assert.equal(fns.setGroupModeFor(sockA(), GID_OFF, 'off', 'Dual Write'), true);
    assert.equal(store.getEffectiveGroupMode(sockA(), GID_OFF), 'off');
    const mirrored = JSON.parse(fs.readFileSync(path.join(TMP, 'data', 'group_modes.json'), 'utf8'));
    assert.equal(mirrored.groups[GID_OFF].mode, 'off');

    assert.equal(fns.setGlobalGroupModeFor(sockA(), 'chat'), true);
    assert.equal(store.getGlobalGroupMode(sockA()), 'chat');
    const mirrored2 = JSON.parse(fs.readFileSync(path.join(TMP, 'data', 'group_modes.json'), 'utf8'));
    assert.equal(mirrored2.globalMode, 'chat');
    assert.equal(mirrored2.groups[GID_OFF].mode, 'chat');

    assert.equal(fns.setGroupModeFor(sockA(), GID_OFF, 'bogus'), false);
    assert.equal(fns.setGlobalGroupModeFor(sockA(), 'bogus'), false);
});

// ---------------------------------------------------------------- (b)
test('(b) getEffectiveGroupMode is 2-arg everywhere; no 1-arg callers remain', () => {
    assert.match(MAIN_SRC, /function getEffectiveGroupMode\(sock, groupJid/);
    assert.match(MAIN_SRC, /function getRouterDiagnostics\(sock = null\)/);

    // main.js-এ getEffectiveGroupMode(...) প্রতিটি কলের আর্গুমেন্টে sock আছে
    // (কমেন্ট লাইন বাদে — সেখানে fail-open উদাহরণটি "ব্যবহার হয় না" বলে লেখা)।
    for (const line of MAIN_SRC.split('\n')) {
        if (line.trim().startsWith('//')) continue;
        for (const m of line.matchAll(/getEffectiveGroupMode\(([^)]*)\)/g)) {
            assert.ok(
                m[1].trim().startsWith('sock'),
                `1-arg getEffectiveGroupMode call remains: ${line.trim()}`
            );
        }
    }

    // chatbot.js: global হুক 2-arg; 1-arg কল নেই।
    assert.ok(CHATBOT_SRC.includes('__MAYA_GET_GROUP_MODE__(sock, chatId)'));
    assert.ok(!CHATBOT_SRC.includes('__MAYA_GET_GROUP_MODE__(chatId)'));

    // alive.js / help.js: diagnostics-এ sock পাস হয়; no-arg কল নেই।
    assert.ok(ALIVE_SRC.includes('getRouterDiagnostics(sock)'));
    assert.ok(!ALIVE_SRC.includes('getRouterDiagnostics()'));
    assert.ok(HELP_SRC.includes('function getMainDiagnosticsCached(sock'));
    assert.ok(HELP_SRC.includes('getMainDiagnosticsCached(sock)'));
    assert.ok(HELP_SRC.includes('getRouterDiagnostics(sock)'));
    assert.ok(!HELP_SRC.includes('getRouterDiagnostics()'));
    assert.ok(!HELP_SRC.includes('getMainDiagnosticsCached()'));
});

// ---------------------------------------------------------------- (c)
test('(c) fail-closed: module-load failure falls back to legacy, never chat/public', () => {
    cleanTenantDirs();
    const legacy = {
        globalMode: 'off',
        groups: { [GID_OFF]: { mode: 'off', name: 'Legacy', updatedAt: 1 } }
    };
    const fns = runMainGroupFns({ storeOverride: null, storeOk: false, legacy });

    assert.equal(fns.getEffectiveGroupMode(sockA(), GID_OFF), 'off');
    // untracked গ্রুপেও legacy globalMode 'off' — 'chat' নয়।
    assert.equal(fns.getEffectiveGroupMode(sockA(), GID_UNTRACKED), 'off');
    assert.equal(fns.getGlobalGroupModeFor(sockA()), 'off');
    assert.equal(fns.listTrackedGroupModes(sockA()).length, 1);

    // store লোড আছে কিন্তু কল throw করলে (ডিস্ক এরর) — তাও legacy-তে পড়ে।
    const throwingStore = {
        getEffectiveGroupMode() { throw new Error('disk boom'); },
        getGlobalGroupMode() { throw new Error('disk boom'); },
        getGroupEntry() { throw new Error('disk boom'); },
        listTrackedGroups() { throw new Error('disk boom'); },
        setGroupMode() { throw new Error('disk boom'); },
        setGlobalGroupMode() { throw new Error('disk boom'); }
    };
    const fnsThrow = runMainGroupFns({ storeOverride: throwingStore, storeOk: true, legacy });
    assert.equal(fnsThrow.getEffectiveGroupMode(sockA(), GID_OFF), 'off');
    assert.equal(fnsThrow.getEffectiveGroupMode(sockA(), GID_UNTRACKED), 'off');

    // Source-level: LOUD fail-closed warn আছে; Claude-র fail-open
    // ফলব্যাক কোড হিসেবে নেই (শুধু কমেন্টে "ব্যবহার হয় না" বলে উল্লেখ)।
    assert.ok(MAIN_SRC.includes('[TenantStateStore][FAIL-CLOSED]'));
    assert.ok(!MAIN_SRC.includes('getPublicMode: () => true'));
    const failOpenLines = MAIN_SRC.split('\n').filter((l) => l.includes("() => 'chat'"));
    assert.equal(failOpenLines.length, 1);
    assert.ok(failOpenLines[0].trim().startsWith('//'));
    // Legacy fallback পথ মুছে ফেলা হয়নি (GROUP_MODES_FILE + loadGroupModes)।
    assert.ok(MAIN_SRC.includes('GROUP_MODES_FILE'));
    assert.ok(MAIN_SRC.includes('loadGroupModes()'));
});

// ---------------------------------------------------------------- (d)
test('(d) legacy migration: data/group_modes.json -> data/tenants/root/state.json', () => {
    cleanTenantDirs();
    fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
    fs.writeFileSync(
        path.join(TMP, 'data', 'group_modes.json'),
        JSON.stringify({
            globalMode: 'off',
            groups: { '999@g.us': { mode: 'off', name: 'Legacy Grp', updatedAt: 1 } }
        }),
        'utf8'
    );
    store._clearCacheForTests();

    assert.equal(store.getEffectiveGroupMode(rootSock(), '999@g.us'), 'off');
    assert.equal(store.getGlobalGroupMode(rootSock()), 'off');
    const migratedPath = path.join(TMP, 'data', 'tenants', 'root', 'state.json');
    assert.ok(fs.existsSync(migratedPath), 'root state.json created by migration');
    const migrated = JSON.parse(fs.readFileSync(migratedPath, 'utf8'));
    assert.equal(migrated.migratedFromLegacy, true);
    assert.equal(migrated.groupModes.globalMode, 'off');
    assert.equal(migrated.groupModes.groups['999@g.us'].mode, 'off');
});
