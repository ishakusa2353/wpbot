'use strict';
/**
 * Maya Stage 3 Phase A — A2: atomic store + file lock + .bak ফেরত
 * (plan §3.1 N-2, §3.4 mayaAtomicStore contract, §3.2 M-3/M-4, §5 PA-2,
 * §6 A2 row).
 *
 * Verifies:
 *  T1 tmp -> fsync -> rename (fsyncSync spy প্রমাণ করে fsync হয়),
 *     লেখার পর কোনো .tmp অবশিষ্ট থাকে না।
 *  T2 .bak তৈরি হয় + corrupt-পড়ায় .bak ফেরত; দুটোই corrupt হলে fallback।
 *  T3 legacy byte-identical round-trip (envelope:false হলে বাইট হুবহু
 *     আগের মতো — pretty + compact দুটোই)।
 *  T4 envelope opt-in: {version, updatedAt, tenantId, payload}।
 *  T5 concurrent লেখা serialize হয় (withFileLock — 10 parallel লেখায়
 *     প্রতিটি লেখা নিজের মানই ফেরত পড়ে, ফাইল কখনো corrupt হয় না)।
 *  T6 containment throw (`../` পথ, absolute পাথ, খালি/unsafe tenantId)।
 *  T7 lock timeout (10s ডিফল্ট; ছোট timeout দিয়ে যাচাই)।
 *  T8 sanitizeSegment।
 *  T9 tenantManager delegate: atomicWriteJson/readJsonSafe — সিগনেচার ও
 *     byte-আকৃতি অপরিবর্তিত, .bak ফেরত নতুন আচরণ।
 *  T10 tenantStateStore saveState — tenantManager অনুপস্থিত থাকলে সরাসরি
 *      mayaAtomicStore কল (vm-এ stubbed tenantManager দিয়ে)।
 *  T11 main.js delegate: static (mayaAtomicStore delegate, atomicWriteJson-এ
 *      renameSync নেই) + vm-extract behavioural (fallback পথে লেখা হয়)।
 *  T12 re-scan: তিন ফাইলের কোথাও আর tmp+rename কপি নেই।
 *
 * Plain node:test + node:assert/strict. tmpDir isolation — repo-তে লেখে
 * না (T6-এ writeTenantJson-এর জন্য process.cwd() সাময়িকভাবে TMP-তে নিয়ে
 * finally-তে WORK-এ ফেরানো হয় — S6 প্যাটার্ন)।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const after = require('node:test').after;
const vm = require('node:vm');

const WORK = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');
const TENANT_MANAGER_SRC = fs.readFileSync(path.join(WORK, 'lib', 'tenantManager.js'), 'utf8');
const TENANT_STATE_STORE_SRC = fs.readFileSync(path.join(WORK, 'lib', 'tenantStateStore.js'), 'utf8');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-a2-'));

after(() => {
    // S6 pattern: cwd আগে WORK-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে ফেললে
    // node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

const store = require('../lib/mayaAtomicStore');
const tenantManager = require('../lib/tenantManager');

function tmpFile(name) {
    return path.join(TMP, name);
}

function listTmpLeftovers() {
    return fs.readdirSync(TMP).filter((f) => f.endsWith('.tmp'));
}

// main.js থেকে একটি ফাংশন brace-matching দিয়ে তোলা (S4 প্যাটার্ন)।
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

// ---------------------------------------------------------------- T1
test('T1: tmp -> fsync -> rename; fsyncSync spy প্রমাণ করে fsync হয়', () => {
    const f = tmpFile('t1.json');
    const data = { a: 1, b: 'x' };
    let fsyncCalls = 0;
    const origFsync = fs.fsyncSync;
    fs.fsyncSync = (...args) => { fsyncCalls += 1; return origFsync(...args); };
    try {
        assert.equal(store.atomicWriteJson(f, data), true);
    } finally {
        fs.fsyncSync = origFsync;
    }
    assert.ok(fsyncCalls >= 1, `fsyncSync ডাকা হয়নি (calls=${fsyncCalls})`);
    assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(data, null, 2));
    assert.deepEqual(listTmpLeftovers(), []);
});

// ---------------------------------------------------------------- T2
test('T2: .bak তৈরি হয় + corrupt-পড়ায় .bak ফেরত; দুটোই corrupt হলে fallback', () => {
    const f = tmpFile('t2.json');
    const v1 = { v: 1 };
    const v2 = { v: 2 };
    assert.equal(store.atomicWriteJson(f, v1), true);
    assert.equal(fs.existsSync(`${f}.bak`), false, 'প্রথম লেখায় .bak থাকার কথা নয়');
    assert.equal(store.atomicWriteJson(f, v2), true);
    assert.ok(fs.existsSync(`${f}.bak`), '.bak তৈরি হয়নি');
    assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), v1);
    assert.deepEqual(store.readJson(f), v2);

    // মূল ফাইল corrupt করলে .bak ফেরে (purge নয় — ফাইল মুছে যায় না)।
    fs.writeFileSync(f, '{corrupt json!!!', 'utf8');
    assert.deepEqual(store.readJson(f), v1);
    assert.ok(fs.existsSync(f), 'corrupt ফাইল purge করা যাবে না');

    // .bak-ও corrupt হলে fallback।
    fs.writeFileSync(`${f}.bak`, 'nope{', 'utf8');
    assert.deepEqual(store.readJson(f, { fb: true }), { fb: true });

    // অনুপস্থিত ফাইল -> fallback।
    assert.equal(store.readJson(tmpFile('nope.json'), null), null);
});

// ---------------------------------------------------------------- T3
test('T3: legacy byte-identical round-trip (envelope:false)', () => {
    const data = { publicMode: true, groupModes: { globalMode: 'cmd', groups: {} }, updatedAt: 123 };
    const f = tmpFile('t3.json');
    assert.equal(store.atomicWriteJson(f, data, { envelope: false }), true);
    assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(data, null, 2));
    assert.deepEqual(store.readJson(f), data);

    // main.js-এর compact পথ (router prefs / group_modes / takeover /
    // power) — এক লাইনে JSON, আগের byte-আকৃতি অপরিবর্তিত।
    const fc = tmpFile('t3c.json');
    assert.equal(store.atomicWriteJson(fc, data, { envelope: false, compact: true }), true);
    assert.equal(fs.readFileSync(fc, 'utf8'), JSON.stringify(data));
});

// ---------------------------------------------------------------- T4
test('T4: envelope opt-in — {version, updatedAt, tenantId, payload}', () => {
    const f = tmpFile('t4.json');
    const data = { hello: 'world' };
    assert.equal(store.atomicWriteJson(f, data, { envelope: true, tenantId: 'root' }), true);
    const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(parsed.version, 1);
    assert.equal(typeof parsed.updatedAt, 'number');
    assert.ok(parsed.updatedAt > 0);
    assert.equal(parsed.tenantId, 'root');
    assert.deepEqual(parsed.payload, data);

    // envelope:false-তে কোনো মোড়ক নেই।
    const f2 = tmpFile('t4b.json');
    store.atomicWriteJson(f2, data, { envelope: false });
    const parsed2 = JSON.parse(fs.readFileSync(f2, 'utf8'));
    assert.equal(parsed2.version, undefined);
    assert.deepEqual(parsed2, data);
});

// ---------------------------------------------------------------- T5
test('T5: concurrent লেখা serialize হয় — 10 parallel, ফাইল কখনো corrupt নয়', async () => {
    const f = tmpFile('t5.json');
    const seen = [];
    await Promise.all(Array.from({ length: 10 }, (_, i) => (
        store.withFileLock(f, () => {
            assert.equal(store.atomicWriteJson(f, { n: i }, { envelope: false }), true);
            const back = store.readJson(f);
            // লক ছাড়া interleave হলে নিজের মান ফেরত পড়ত না।
            assert.equal(back.n, i, `লেখা ${i} পড়ায় ${back.n} পাওয়া গেল`);
            seen.push(i);
        })
    )));
    assert.equal(seen.length, 10);
    const final = store.readJson(f);
    assert.ok(Number.isInteger(final.n) && final.n >= 0 && final.n <= 9, 'শেষ মান অক্ষত নয়');
    assert.deepEqual(listTmpLeftovers(), []);
});

// ---------------------------------------------------------------- T6
test('T6: containment throw — `../`, absolute পাথ, খালি/unsafe tenantId', () => {
    // writeTenantJson process.cwd()/data/tenants/... ব্যবহার করে, তাই
    // এই টেস্টে cwd সাময়িকভাবে TMP-তে নিয়ে finally-তে ফেরানো হয়।
    process.chdir(TMP);
    try {
        assert.throws(() => store.writeTenantJson('root', '../escape.json', {}), /traversal|containment/);
        assert.throws(() => store.writeTenantJson('root', 'a/../../escape.json', {}), /traversal|containment/);
        assert.throws(() => store.writeTenantJson('root', '/abs/escape.json', {}), /absolute/);
        assert.throws(() => store.writeTenantJson('', 'state.json', {}), /tenantId/);
        assert.throws(() => store.writeTenantJson('../evil', 'state.json', {}), /tenantId/);
        assert.throws(() => store.writeTenantJson('a/b', 'state.json', {}), /tenantId/);

        // বৈধ পথ: data/tenants/<id>/ ভেতরে লেখা হয়, round-trip হয়।
        assert.equal(store.writeTenantJson('19990000099', 'state.json', { ok: true }), true);
        const p = path.join(TMP, 'data', 'tenants', '19990000099', 'state.json');
        assert.deepEqual(store.readJson(p), { ok: true });
        assert.ok(!fs.existsSync(path.join(TMP, 'escape.json')), 'containment ভেঙে বাইরে লেখা হয়েছে');
    } finally {
        process.chdir(WORK);
    }
});

// ---------------------------------------------------------------- T7
test('T7: lock timeout — 10s ডিফল্ট; অপেক্ষা ছাড়ালে error, fn চলে না', async () => {
    assert.equal(store.LOCK_TIMEOUT_MS, 10000);
    const f = tmpFile('t7.json');
    let firstDone = false;
    const first = store.withFileLock(f, () => new Promise((resolve) => {
        setTimeout(() => { firstDone = true; resolve('first'); }, 600);
    }));
    let secondFnRan = false;
    await assert.rejects(
        store.withFileLock(f, () => { secondFnRan = true; return 'second'; }, { timeoutMs: 100 }),
        /timeout/
    );
    assert.equal(secondFnRan, false, 'timed-out caller-এর fn চালানো যাবে না');
    assert.equal(await first, 'first');
    assert.equal(firstDone, true);
    // timeout-এর পর লক আবার ব্যবহারযোগ্য।
    assert.equal(await store.withFileLock(f, () => 'after'), 'after');
});

// ---------------------------------------------------------------- T8
test('T8: sanitizeSegment — traversal সেগমেন্ট কখনো ফেরে না', () => {
    assert.equal(store.sanitizeSegment('../'), '_');
    assert.equal(store.sanitizeSegment('..'), '_');
    assert.equal(store.sanitizeSegment('a/b'), 'a_b');
    assert.equal(store.sanitizeSegment('a\\b'), 'a_b');
    assert.equal(store.sanitizeSegment('ok-name_1.2'), 'ok-name_1.2');
    assert.equal(store.sanitizeSegment(''), '_');
    assert.equal(store.sanitizeSegment('a b!'), 'a_b_');
});

// ---------------------------------------------------------------- T9
test('T9: tenantManager delegate — সিগনেচার/byte-আকৃতি অপরিবর্তিত, .bak ফেরত নতুন', () => {
    const f = tmpFile('t9.json');
    const v1 = { name: 'a' };
    const v2 = { name: 'b' };
    assert.equal(tenantManager.atomicWriteJson(f, v1), true);
    assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(v1, null, 2));
    assert.equal(tenantManager.atomicWriteJson(f, v2), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), v1);

    // corrupt হলে .bak ফেরে — এটা A2-এর নতুন আচরণ (আগে fallback ফিরত)।
    fs.writeFileSync(f, '{broken', 'utf8');
    assert.deepEqual(tenantManager.readJsonSafe(f, null), v1);
    assert.deepEqual(tenantManager.readJsonSafe(tmpFile('missing.json'), { d: 1 }), { d: 1 });
    assert.match(TENANT_MANAGER_SRC, /require\('\.\/mayaAtomicStore'\)/);
    assert.match(TENANT_MANAGER_SRC, /mayaAtomicStore\.atomicWriteJson\(filePath, data, \{ envelope: false \}\)/);
});

// ---------------------------------------------------------------- T10
test('T10: tenantStateStore saveState — tenantManager অনুপস্থিত থাকলে সরাসরি mayaAtomicStore', () => {
    // tenantStateStore vm-এ লোড করা হয়: tenantManager stub-এ
    // atomicWriteJson/readJsonSafe নেই (শুধু identity + পাথ), mayaProfile
    // stub cap দেয়, mayaAtomicStore আসল মডিউল। লেখা TMP-র ভেতরে যায়।
    const tenantId = '19990000098';
    const tenantManagerStub = {
        resolveTenantIdentity: () => ({ tenantId }),
        getTenantDataPath: (_sock, name) => path.join(TMP, 'data', 'tenants', tenantId, name)
    };
    const sandbox = {
        module: { exports: {} },
        exports: {},
        __dirname: path.join(WORK, 'lib'),
        __filename: path.join(WORK, 'lib', 'tenantStateStore.js'),
        process,
        Buffer,
        console,
        setTimeout,
        clearTimeout,
        Date,
        require: (id) => {
            if (id === 'fs') return fs;
            if (id === 'path') return path;
            if (id === './tenantManager') return tenantManagerStub;
            if (id === './mayaProfile') return { getProfileCaps: () => ({ maxTrackedGroups: 120 }) };
            if (id === './mayaAtomicStore') return store;
            throw new Error(`unexpected require ${id}`);
        }
    };
    sandbox.exports = sandbox.module.exports;
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(TENANT_STATE_STORE_SRC, sandbox, { filename: 'tenantStateStore.vm.js' });
    const vmStore = sandbox.module.exports;

    const sock = { user: { id: `${tenantId}:1@s.whatsapp.net` } };
    const gid = '1212121212-121@g.us';
    assert.equal(vmStore.setGroupMode(sock, gid, 'off', 'T10'), true);
    const p = path.join(TMP, 'data', 'tenants', tenantId, 'state.json');
    assert.ok(fs.existsSync(p), 'সরাসরি atomic store পথে state.json লেখা হয়নি');
    const saved = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(saved.groupModes.groups[gid].mode, 'off');
    // inline fallback আর নেই — সোর্সে tmp+rename কপি নেই।
    assert.ok(!TENANT_STATE_STORE_SRC.includes('renameSync'), 'tenantStateStore-এ renameSync কপি রয়ে গেছে');
    assert.match(TENANT_STATE_STORE_SRC, /mayaAtomicStore\?\.atomicWriteJson/);
});

// ---------------------------------------------------------------- T11
test('T11: main.js delegate — static + vm-extract behavioural', () => {
    assert.match(MAIN_SRC, /safeRequire\('\.\/lib\/mayaAtomicStore'/);
    const fnSrc = extractFn(MAIN_SRC, 'atomicWriteJson');
    assert.match(fnSrc, /mayaAtomicStore/);
    assert.ok(!fnSrc.includes('renameSync'), 'main.js atomicWriteJson-এ tmp+rename কপি রয়ে গেছে');

    // vm-extract (S4 প্যাটার্ন): sandbox-এ mayaAtomicStore নেই, তাই
    // fallback পথে লেখা হয় — S4 (a2)-এর mirror-লেখা এভাবেই বাঁচে।
    const sb = { console, process, fs, path };
    vm.createContext(sb);
    vm.runInContext(`${fnSrc}\nthis.__aw = atomicWriteJson;`, sb);
    const f = tmpFile('t11.json');
    assert.equal(sb.__aw(f, { x: 1 }), true);
    assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify({ x: 1 }, null, 2));
    const fc = tmpFile('t11c.json');
    assert.equal(sb.__aw(fc, { x: 1 }, true), true);
    assert.equal(fs.readFileSync(fc, 'utf8'), JSON.stringify({ x: 1 }));
});

// ---------------------------------------------------------------- T12
test('T12: re-scan — তিন ফাইলের কোথাও আর tmp+rename কপি নেই', () => {
    assert.ok(!TENANT_MANAGER_SRC.includes('renameSync'), 'tenantManager-এ renameSync রয়ে গেছে');
    assert.ok(!TENANT_STATE_STORE_SRC.includes('renameSync'), 'tenantStateStore-এ renameSync রয়ে গেছে');
    assert.ok(!MAIN_SRC.includes('renameSync'), 'main.js-এ renameSync রয়ে গেছে');
    assert.ok(!MAIN_SRC.includes('.tmp-'), 'main.js-এ পুরোনো tmp-নাম প্যাটার্ন রয়ে গেছে');
    assert.ok(!TENANT_MANAGER_SRC.includes('.tmp'), 'tenantManager-এ পুরোনো tmp প্যাটার্ন রয়ে গেছে');
});
