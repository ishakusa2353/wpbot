'use strict';
/**
 * Maya Final Directive §2 — S25 identity graph tests (plan T-2).
 *
 * D1-2-এ যা আছে (env-guard + pending-LID queue):
 *  - verifyEnvRoot(): Q3-modified — ভুল .env উপেক্ষিত, ফ্রোজেন রুট,
 *    বুট কখনো fail-closed নয়; one-shot Self-Chat অ্যালার্ট।
 *  - queueLearnedRootLid(): Q4 — নীরব auto-learn বন্ধ; শেখা LID
 *    pending-কিউতে যায়, verified-সেটে নয় (fail-closed যতক্ষণ না অনুমোদিত)।
 *  - saveVerifiedOwnerLid delegation (behavioral): root-ফোন ম্যাচে নতুন
 *    LID কিউতে যায়, কিন্তু LID-একা তখনো false দেয়।
 *  - settings.js বুট (subprocess): ভুল .env → frozen + [RootGuard] warn।
 *
 * D2-1-এ এই ফাইলেই গ্রাফ-সেকশন (UID স্কিম, seed/migration, alias-learn,
 * conflict-প্রত্যাখ্যান, envelope+lock) যোগ হয়েছে — নিচে D2-1 সেকশন দেখো।
 * গ্রাফ-টেস্টে আলাদা tmpDir (graph._setDataDirForTests); repo-তে লেখে না।
 * Plain node:test + node:assert/strict; কিউ-ফাইল tmpDir-isolation
 * (repo-তে লেখে না); CI=true আগেই সেট করা।
 */
process.env.CI = 'true';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const settings = require('../settings');
const isOwner = require('../lib/isOwner');
const lock = require('../lib/superOwnerLock');
const graph = require('../lib/identityGraph');

const ROOT_PHONE = '8801869332798';
const ROOT_LID = '214401160331317@lid';
const SECOND_NUMBER = '8801700000000';
const BLOCKED_LID = '216123442245856@lid';
const NEW_LID = '214401160331318@lid';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s25-'));
lock._setDataDirForTests(TMP_DIR);
const PENDING_FILE = path.join(TMP_DIR, 'pending_root_lids.json');
const GRAPH_DIRS = [];
test.after(() => {
    // সতর্কতা: graph/lock-এর _reset*() ডেকো না — ওগুলো DATA_DIR
    // ডিফল্টে (work/data/) ফেরায়; lingering handle-এর পরের কোনো
    // অ্যাক্সেস repo-তে ফাইল লিখত (S26-এ দেখা গেছে)। tmp dir মুছলেই যথেষ্ট।
    for (const d of GRAPH_DIRS) {
        try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    }
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

function freshGraphDir(files = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s25g-'));
    GRAPH_DIRS.push(dir);
    for (const [name, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    }
    graph._setDataDirForTests(dir);
    return dir;
}

function clearQueue() {
    try { fs.unlinkSync(PENDING_FILE); } catch {}
}

function readQueueFile() {
    return JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8'));
}

// ---------- verifyEnvRoot (pure) ----------

test('S25 env-guard: খালি env → ok, ফ্রোজেন রুট, কোনো warning নয়', () => {
    const r = lock.verifyEnvRoot({});
    assert.equal(r.ok, true);
    assert.equal(r.phone, ROOT_PHONE);
    assert.equal(r.lid, ROOT_LID);
    assert.deepEqual(r.warnings, []);
    assert.equal(r.phoneIgnored, '');
    assert.equal(r.lidIgnored, '');
});

test('S25 env-guard: env == ফ্রোজেন → ok (সঠিক মান)', () => {
    const r = lock.verifyEnvRoot({ envPhone: ROOT_PHONE, envLid: ROOT_LID });
    assert.equal(r.ok, true);
    assert.equal(r.phone, ROOT_PHONE);
});

test('S25 env-guard: ভুল ফোন উপেক্ষিত — ফ্রোজেনেই চলবে + warning', () => {
    const r = lock.verifyEnvRoot({ envPhone: SECOND_NUMBER });
    assert.equal(r.ok, false);
    assert.equal(r.phone, ROOT_PHONE);
    assert.equal(r.phoneIgnored, SECOND_NUMBER);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /8801700000000/);
});

test('S25 env-guard: ভুল LID উপেক্ষিত — ফ্রোজেন LID-ই থাকবে + warning', () => {
    const r = lock.verifyEnvRoot({ envLid: '999999999999999@lid' });
    assert.equal(r.ok, false);
    assert.equal(r.lid, ROOT_LID);
    assert.equal(r.lidIgnored, '999999999999999@lid');
    assert.equal(r.warnings.length, 1);
});

test('S25 env-guard: ফোন + LID দুটোই ভুল → ২ warning, দুটোই উপেক্ষিত', () => {
    const r = lock.verifyEnvRoot({ envPhone: SECOND_NUMBER, envLid: '999999999999999@lid' });
    assert.equal(r.ok, false);
    assert.equal(r.warnings.length, 2);
    assert.equal(r.phoneIgnored, SECOND_NUMBER);
    assert.equal(r.lidIgnored, '999999999999999@lid');
    assert.equal(r.phone, ROOT_PHONE);
    assert.equal(r.lid, ROOT_LID);
});

test('S25 env-guard: one-shot অ্যালার্ট — stash → take একবারই দেয়', () => {
    assert.equal(lock.peekEnvRootAlert(), null);
    lock.verifyEnvRoot({ envPhone: SECOND_NUMBER, stashAlert: true });
    const alert = lock.peekEnvRootAlert();
    assert.match(alert, /রুট-গার্ড অ্যালার্ট/);
    assert.match(alert, /8801700000000/);
    assert.match(alert, /8801869332798/);
    assert.match(alert, /ROOT_SUPER_OWNER=8801869332798/);
    assert.equal(lock.takeEnvRootAlert(), alert);
    assert.equal(lock.takeEnvRootAlert(), null);
    assert.equal(lock.peekEnvRootAlert(), null);
});

// ---------- frozen constants / guards ----------

test('S25 frozen: lock-এর ধ্রুবক settings-এর মানের সাথে একই', () => {
    assert.equal(lock.FROZEN_ROOT_PHONE, settings.rootSuperOwner);
    assert.equal(lock.FROZEN_ROOT_LID, settings.ownerLid);
    assert.deepEqual(lock.getFrozenRoot(), { phone: ROOT_PHONE, lid: ROOT_LID });
});

test('S25 assertNotRoot: root পরিচয় true, বাকিরা false', () => {
    assert.equal(lock.assertNotRoot(ROOT_PHONE, ''), true);
    assert.equal(lock.assertNotRoot('', ROOT_LID), true);
    assert.equal(lock.assertNotRoot(ROOT_LID, ''), true);
    assert.equal(lock.assertNotRoot(SECOND_NUMBER, ''), false);
    assert.equal(lock.assertNotRoot('', '123456789012345@lid'), false);
    assert.equal(lock.assertNotRoot('', ''), false);
});

test('S25 isSuperOwnerUid: আপাতত শুধু ROOT-000 (গ্রাফ D2-1-এ)', () => {
    assert.equal(lock.isSuperOwnerUid('ROOT-000'), true);
    assert.equal(lock.isSuperOwnerUid('root-000'), true);
    assert.equal(lock.isSuperOwnerUid('USR-001'), false);
    assert.equal(lock.isSuperOwnerUid(''), false);
});

// ---------- pending queue ----------

test('S25 queue: অবৈধ / ফ্রোজেন-রুট / ব্লকড LID প্রত্যাখ্যাত', () => {
    clearQueue();
    assert.deepEqual(lock.queueLearnedRootLid(''), { ok: false, queued: false, reason: 'invalid' });
    assert.equal(lock.queueLearnedRootLid(ROOT_LID).reason, 'already-root');
    assert.equal(lock.queueLearnedRootLid(BLOCKED_LID).reason, 'blocked');
    assert.equal(fs.existsSync(PENDING_FILE), false);
});

test('S25 queue: নতুন LID কিউতে যায় — ফাইলেও থাকে, status pending', () => {
    clearQueue();
    const r = lock.queueLearnedRootLid(NEW_LID, { source: 'test-source', phone: ROOT_PHONE });
    assert.equal(r.ok, true);
    assert.equal(r.queued, true);
    assert.equal(r.entry.lid, NEW_LID);
    assert.equal(r.entry.status, 'pending');
    assert.equal(r.entry.source, 'test-source');
    assert.equal(r.entry.phone, ROOT_PHONE);
    assert.ok(r.entry.firstSeenAt);
    const onDisk = readQueueFile();
    assert.equal(onDisk.length, 1);
    assert.equal(onDisk[0].lid, NEW_LID);
    assert.equal(onDisk[0].status, 'pending');
});

test('S25 queue: duplicate দ্বিতীয়বার ঢোকে না', () => {
    clearQueue();
    lock.queueLearnedRootLid(NEW_LID, { source: 'a' });
    const r = lock.queueLearnedRootLid(NEW_LID, { source: 'b' });
    assert.equal(r.ok, true);
    assert.equal(r.queued, false);
    assert.equal(r.reason, 'duplicate');
    assert.equal(readQueueFile().length, 1);
});

test('S25 queue: cap 10 — ১১তম এলে সবচেয়ে পুরোনো FIFO-তে যায়', () => {
    clearQueue();
    const lids = [];
    for (let i = 1; i <= 11; i++) lids.push(`9000000000000${String(i).padStart(2, '0')}@lid`);
    for (let i = 0; i < 10; i++) {
        const r = lock.queueLearnedRootLid(lids[i], { source: 'cap-test' });
        assert.equal(r.queued, true, `LID ${i + 1} কিউতে যাবে`);
    }
    assert.equal(lock.getPendingRootLids().length, 10);
    const r11 = lock.queueLearnedRootLid(lids[10], { source: 'cap-test' });
    assert.equal(r11.queued, true);
    assert.equal(r11.dropped, lids[0]);
    const after = lock.getPendingRootLids();
    assert.equal(after.length, 10);
    assert.equal(after.some((e) => e.lid === lids[0]), false);
    assert.equal(after.some((e) => e.lid === lids[10]), true);
});

test('S25 queue: approve → approved + decidedAt; reject → মুছে যায়', () => {
    clearQueue();
    lock.queueLearnedRootLid(NEW_LID, { source: 'decide-test' });
    const ap = lock.approvePendingRootLid(NEW_LID);
    assert.equal(ap.ok, true);
    assert.equal(ap.entry.status, 'approved');
    assert.ok(ap.entry.decidedAt);
    assert.equal(lock.approvePendingRootLid(NEW_LID).reason, 'already-approved');
    assert.equal(lock.approvePendingRootLid('555555555555555@lid').reason, 'not-found');
    const rj = lock.rejectPendingRootLid(NEW_LID);
    assert.equal(rj.ok, true);
    assert.equal(lock.getPendingRootLids().length, 0);
    assert.equal(lock.rejectPendingRootLid(NEW_LID).reason, 'not-found');
});

// ---------- saveVerifiedOwnerLid delegation (behavioral) ----------

test('S25 delegation: root-ফোন ম্যাচে নতুন LID কিউতে যায়, কিন্তু LID-একা তখনো false (fail-closed)', async () => {
    clearQueue();
    const m = {
        key: {
            fromMe: false,
            participant: `${ROOT_PHONE}@s.whatsapp.net`,
            remoteJid: `${ROOT_PHONE}@s.whatsapp.net`,
            remoteJidAlt: NEW_LID,
            id: 's25-delegation-mid'
        }
    };
    assert.equal(await isOwner.isSuperOwner(`${ROOT_PHONE}@s.whatsapp.net`, null, null, m), true,
        'root ফোন-ম্যাচে isSuperOwner true');
    const q = lock.getPendingRootLids();
    assert.equal(q.length, 1, 'নতুন LID কিউতে গেছে');
    assert.equal(q[0].lid, NEW_LID);
    assert.equal(q[0].status, 'pending');
    assert.equal(q[0].source, 'owner-phone-match');
    // Q4-এর মূল: অনুমোদন ছাড়া LID-একা কখনো Tier-0 নয়।
    assert.equal(await isOwner.isSuperOwner(NEW_LID, null, null, null), false,
        'অননুমোদিত শেখা LID একা Tier-0 নয়');
});

// ---------- settings boot (subprocess) ----------

function runSettingsBoot(extraEnv) {
    const env = { ...process.env, CI: 'true' };
    if (extraEnv) {
        for (const [k, v] of Object.entries(extraEnv)) {
            if (v === undefined) delete env[k];
            else env[k] = v;
        }
    }
    return spawnSync(process.execPath, ['-e',
        "const s=require('./settings'); console.log(JSON.stringify({root:s.rootSuperOwner,lid:s.ownerLid,ok:s.envRootCheck.ok,warnings:s.envRootCheck.warnings.length}));"
    ], { cwd: APP_ROOT, env, timeout: 30000, encoding: 'utf8' });
}

test('S25 boot: ভুল .env → frozen রুট + [RootGuard] warn (subprocess)', () => {
    const res = runSettingsBoot({ ROOT_SUPER_OWNER: SECOND_NUMBER, ROOT_SUPER_OWNER_LID: '999999999999999@lid' });
    assert.equal(res.status, 0, res.stderr.slice(0, 300));
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.equal(out.root, ROOT_PHONE);
    assert.equal(out.lid, ROOT_LID);
    assert.equal(out.ok, false);
    assert.equal(out.warnings, 2);
    assert.match(res.stderr, /\[RootGuard\]/);
    assert.match(res.stderr, /8801700000000/);
});

test('S25 boot: খালি env → frozen রুট, কোনো warn নয় (subprocess)', () => {
    const res = runSettingsBoot({ ROOT_SUPER_OWNER: undefined, ROOT_SUPER_OWNER_LID: undefined });
    assert.equal(res.status, 0, res.stderr.slice(0, 300));
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.equal(out.root, ROOT_PHONE);
    assert.equal(out.ok, true);
    assert.equal(out.warnings, 0);
    assert.ok(!/\[RootGuard\]/.test(res.stderr), 'খালি env-এ warn আসবে না');
});

test('S25 boot: bare BD নম্বর (01869...) → ফ্রোজেনে normalize হয়ে ok (subprocess)', () => {
    const res = runSettingsBoot({ ROOT_SUPER_OWNER: '01869332798', ROOT_SUPER_OWNER_LID: undefined });
    assert.equal(res.status, 0, res.stderr.slice(0, 300));
    const out = JSON.parse(res.stdout.trim().split('\n').pop());
    assert.equal(out.root, ROOT_PHONE);
    assert.equal(out.ok, true);
    assert.ok(!/\[RootGuard\]/.test(res.stderr), 'সঠিক নম্বরের bare-রূপে warn আসবে না');
});

// ---------- wiring (source-level) ----------

test('S25 wiring: settings/isOwner/index.js-এ D1-2 ওয়্যারিং আছে', () => {
    const read = (rel) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
    assert.match(read('settings.js'), /verifyEnvRoot/, 'settings env-guard ডাকে');
    assert.match(read('lib/isOwner.js'), /queueLearnedRootLid/, 'saveVerifiedOwnerLid কিউতে delegate করে');
    assert.ok(!/updatedLids/.test(
        read('lib/isOwner.js').slice(
            read('lib/isOwner.js').indexOf('function saveVerifiedOwnerLid'),
            read('lib/isOwner.js').indexOf('function saveVerifiedOwnerLid') + 1500
        )
    ), 'saveVerifiedOwnerLid আর verified-সেটে সরাসরি লেখে না');
    assert.match(read('index.js'), /takeEnvRootAlert/, 'index.js open-শাখায় Self-Chat অ্যালার্ট');
    assert.match(read('lib/superOwnerLock.js'), /MAX_PENDING/, 'কিউ-cap আছে');
});

// ============================================================
// D2-1 — Unified Identity Graph (lib/identityGraph.js, SHADOW)
// ============================================================

// ---------- A. seed + ROOT-000 ----------

test('S25 graph A1: খালি dir → loadGraph: ROOT-000 seed + shadow + ফাইল লেখা', () => {
    const dir = freshGraphDir();
    const state = graph.loadGraph();
    assert.equal(graph.getMode(), 'shadow');
    assert.equal(state.persons['ROOT-000'].kind, 'root');
    assert.equal(graph.resolveUid(ROOT_PHONE)?.uid, 'ROOT-000');
    assert.equal(graph.resolveUid(ROOT_PHONE)?.confidence, 'verified');
    assert.equal(graph.resolveUid(ROOT_LID)?.uid, 'ROOT-000');
    assert.equal(graph.resolveUid(ROOT_LID)?.confidence, 'verified');
    assert.equal(graph.resolveUid(SECOND_NUMBER), null, 'অচেনা নম্বর null');
    assert.equal(graph.resolveUid(BLOCKED_LID), null, 'blocked LID-ও গ্রাফে নেই');
    const stats = graph.getStats();
    assert.equal(stats.persons, 1);
    assert.equal(stats.rootAliases, 2);
    assert.equal(stats.mode, 'shadow');
    assert.equal(stats.loadedFrom, 'seeded');
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'identity_graph.json'), 'utf8'));
    assert.ok(raw.payload && raw.payload.persons['ROOT-000'], 'envelope-এ payload আছে');
    assert.equal(raw.payload.schemaVersion, 1);
    assert.equal(raw.version, 1, 'mayaAtomicStore envelope সংস্করণ');
    assert.equal(graph.isRootUid('ROOT-000'), true);
    assert.equal(graph.isRootUid('USR-001'), false);
    assert.deepEqual(graph.getPersonPhones('ROOT-000'), [ROOT_PHONE]);
    assert.deepEqual(graph.getPersonLids('ROOT-000'), [ROOT_LID]);
});

test('S25 graph A2: corrupt ফাইল → ROOT-000-সহ fresh seed + warn (purge নয়)', () => {
    const dir = freshGraphDir();
    fs.writeFileSync(path.join(dir, 'identity_graph.json'), '{ corrupt {{{', 'utf8');
    graph._setDataDirForTests(dir);
    const state = graph.loadGraph();
    assert.equal(state.persons['ROOT-000'].uid, 'ROOT-000');
    assert.equal(graph.resolveUid(ROOT_PHONE)?.uid, 'ROOT-000', 'corrupt হলেও root হারায় না');
    assert.ok(graph.getStats().warnings.length >= 1, 'corrupt-সতর্কতা আছে');
    // ফাইল আবার বৈধভাবে লেখা হয়েছে।
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'identity_graph.json'), 'utf8'));
    assert.ok(raw.payload.persons['ROOT-000']);
});

test('S25 graph A3: মূল ফাইল corrupt + .bak বৈধ → .bak fallback', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const created = graph.createPerson({ phones: [SECOND_NUMBER], lids: ['999999999999999@lid'] });
    assert.equal(created.ok, true);
    const uid = created.uid;
    fs.copyFileSync(path.join(dir, 'identity_graph.json'), path.join(dir, 'identity_graph.json.bak'));
    fs.writeFileSync(path.join(dir, 'identity_graph.json'), 'NOT JSON', 'utf8');
    graph._setDataDirForTests(dir);
    graph.loadGraph();
    assert.equal(graph.resolveUid(SECOND_NUMBER)?.uid, uid, '.bak থেকে ব্যক্তি ফিরেছে');
    assert.equal(graph.resolveUid(ROOT_PHONE)?.uid, 'ROOT-000');
});

// ---------- B. migration (seedFromSources) ----------

test('S25 graph B1: migration — lid_map/dynamic/session/pending/env একসাথে', () => {
    const prevExtra = process.env.EXTRA_OWNER_LIDS;
    process.env.EXTRA_OWNER_LIDS = '888888888888888@lid';
    try {
        const dir = freshGraphDir({
            'lid_map.json': {
                '111111111111111@lid': '8801700000000',
                '222222222222222@lid': '8801711111111',
                '214401160331317@lid': '8801869332798',
                '333333333333333@lid': '8801722222222'
            },
            'dynamic_owners.json': {
                lockdown: false,
                owners: { '8801733333333': { phone: '8801733333333', lid: '444444444444444@lid' } }
            },
            'pending_root_lids.json': [
                { lid: '555555555555555@lid', phone: '', source: 'owner-phone-match', firstSeenAt: '2026-11-30T00:00:00.000Z', status: 'approved' },
                { lid: '666666666666666@lid', phone: '', source: 'owner-phone-match', firstSeenAt: '2026-11-30T00:00:00.000Z', status: 'pending' }
            ]
        });
        graph.loadGraph(); // self-seed + migrate
        const report = graph.getLastSeedReport();
        assert.equal(report.created, 4, 'lid_map 3 + dynamic 1 + session 0 — session এন্ট্রি এখানে 0');
        assert.equal(report.rootPairsQueued, 1, 'lid_map-এর root-জোড়া কিউতে, গ্রাফে নয়');
        assert.equal(report.skippedPending, 1, 'অনুমোদনহীন pending আসে না');
        assert.equal(report.rootAliasesAdded, 2, 'approved pending 1 + env ownerLid 1');
        assert.equal(report.skippedConflicts, 0);
        const stats = graph.getStats();
        assert.equal(stats.persons, 5, 'ROOT-000 + 4 USR');
        assert.equal(stats.rootAliases, 4, 'seed 2 + approved 1 + env 1');
        assert.equal(stats.nextUsr, 5);
        // lid_map ব্যক্তি — learned (R-3)।
        const a = graph.resolveUid('8801700000000');
        assert.equal(a?.confidence, 'learned');
        assert.equal(graph.resolveUid('111111111111111@lid')?.uid, a.uid);
        assert.equal(graph.resolveUid('8801711111111')?.confidence, 'learned');
        assert.equal(graph.resolveUid('8801722222222')?.confidence, 'learned');
        // dynamic ব্যক্তি — verified।
        const d = graph.resolveUid('8801733333333');
        assert.equal(d?.confidence, 'verified');
        assert.equal(graph.resolveUid('444444444444444@lid')?.uid, d.uid);
        // approved pending → ROOT-000 verified; অননুমোদিত → null।
        assert.equal(graph.resolveUid('555555555555555@lid')?.uid, 'ROOT-000');
        assert.equal(graph.resolveUid('555555555555555@lid')?.confidence, 'verified');
        assert.equal(graph.resolveUid('666666666666666@lid'), null);
        assert.equal(graph.resolveUid('888888888888888@lid')?.uid, 'ROOT-000');
        // root-জোড়ার LID (seed-এরটাই) ROOT-000-ই থাকে, নতুন alias বাড়ে না।
        assert.equal(graph.resolveUid(ROOT_LID)?.uid, 'ROOT-000');
    } finally {
        if (prevExtra === undefined) delete process.env.EXTRA_OWNER_LIDS;
        else process.env.EXTRA_OWNER_LIDS = prevExtra;
    }
});

test('S25 graph B2: session-এন্ট্রি ইমপোর্ট + migration পুনরায় চালালে idempotent', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const r1 = graph.seedFromSources(
        { lidMap: {}, dynamicOwners: {}, pending: [] },
        { sessionEntries: [{ phone: '8801744444444', lid: '777777777777777@lid' }] }
    );
    assert.equal(r1.created, 1);
    const hit = graph.resolveUid('8801744444444');
    assert.equal(hit?.confidence, 'verified');
    assert.equal(graph.getPerson(hit.uid)?.roles.includes('session'), true);
    assert.equal(graph.resolveUid('777777777777777@lid')?.uid, hit.uid);
    // আবার চালালে: created 0, merged-এ গোনা, USR-নম্বর বাড়ে না।
    const before = graph.getStats();
    const r2 = graph.seedFromSources(
        {
            lidMap: { '777777777777777@lid': '8801744444444' },
            dynamicOwners: { '8801744444444': { phone: '8801744444444', lid: '777777777777777@lid' } },
            pending: []
        },
        { sessionEntries: [{ phone: '8801744444444', lid: '777777777777777@lid' }] }
    );
    assert.equal(r2.created, 0);
    assert.ok(r2.merged >= 1, 'আগের ব্যক্তিতে merge হয়েছে');
    assert.equal(graph.getStats().nextUsr, before.nextUsr);
    assert.equal(graph.getStats().persons, before.persons);
});

// ---------- C. alias learn / conflict / revoke ----------

test('S25 graph C1: create/learn/upgrade + ROOT-000 passive-learn নিষেধ (Q4)', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const c1 = graph.createPerson({ phones: ['8801755555555'], lids: ['999999999999999@lid'], displayName: 'Test One' });
    assert.equal(c1.ok, true);
    assert.equal(c1.uid, 'USR-001');
    assert.equal(graph.resolveUid('8801755555555')?.confidence, 'verified');
    const learned = graph.learnAlias('USR-001', '8801766666666', { source: 'group-meta', confidence: 'learned' });
    assert.equal(learned.ok, true);
    assert.equal(learned.reason, 'learned');
    assert.equal(graph.resolveUid('8801766666666')?.confidence, 'learned');
    const upgraded = graph.learnAlias('USR-001', '8801766666666', { source: 'dm-confirm', confidence: 'verified' });
    assert.equal(upgraded.ok, true);
    assert.equal(upgraded.reason, 'upgraded');
    assert.equal(graph.resolveUid('8801766666666')?.confidence, 'verified');
    // ROOT-000-এ learned নিষেধ।
    const rootLearned = graph.learnAlias('ROOT-000', '8801777777777', { source: 'group-meta', confidence: 'learned' });
    assert.equal(rootLearned.ok, false);
    assert.equal(rootLearned.reason, 'root-no-passive-learn');
    assert.equal(graph.resolveUid('8801777777777'), null);
    // ROOT-000-এ verified (অনুমোদিত পথ) চলে।
    const rootVerified = graph.learnAlias('ROOT-000', '214401160331318@lid', { source: 'pending-approved', confidence: 'verified' });
    assert.equal(rootVerified.ok, true);
    assert.equal(graph.resolveUid('214401160331318@lid')?.uid, 'ROOT-000');
});

test('S25 graph C2: conflict fail-closed — alias অন্য UID-এ বাঁধা যায় না', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const c1 = graph.createPerson({ phones: ['8801755555555'] });
    const c2 = graph.createPerson({ phones: ['8801766666666'] });
    assert.equal(c1.ok, true);
    assert.equal(c2.ok, true);
    const dup = graph.createPerson({ phones: ['8801755555555'] });
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, 'conflict');
    assert.equal(dup.boundTo, c1.uid);
    const steal = graph.learnAlias(c2.uid, '8801755555555', { source: 'x', confidence: 'verified' });
    assert.equal(steal.ok, false);
    assert.equal(steal.reason, 'conflict');
    assert.equal(steal.boundTo, c1.uid);
    assert.equal(graph.resolveUid('8801755555555')?.uid, c1.uid, 'মূল মালিকানা অটুট');
    assert.equal(graph.createPerson({}).ok, false);
    assert.equal(graph.createPerson({}).reason, 'no-alias');
    assert.equal(graph.learnAlias('USR-999', '8801700000000').reason, 'unknown-uid');
    assert.equal(graph.learnAlias(c1.uid, 'not-an-identity').reason, 'invalid-alias');
});

test('S25 graph C3: revoke — alias যায়, ব্যক্তি/UID থাকে, seed-alias অটুট', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const c1 = graph.createPerson({ phones: ['8801755555555'], lids: ['999999999999999@lid'] });
    assert.equal(c1.ok, true);
    const revoked = graph.revokeAlias(c1.uid, '8801755555555');
    assert.equal(revoked.ok, true);
    assert.equal(graph.resolveUid('8801755555555'), null);
    assert.equal(graph.resolveUid('999999999999999@lid')?.uid, c1.uid, 'অন্য alias অটুট');
    assert.ok(graph.getPerson(c1.uid), 'ব্যক্তি মুছে যায় না — UID reuse নেই');
    const c2 = graph.createPerson({ phones: ['8801766666666'] });
    assert.equal(c2.uid, 'USR-002', 'পরের USR ক্রমিক — reuse নয়');
    // ফ্রোজেন seed-alias revoke নয়।
    assert.equal(graph.revokeAlias('ROOT-000', ROOT_PHONE).reason, 'root-seed-alias');
    assert.equal(graph.revokeAlias('ROOT-000', ROOT_LID).reason, 'root-seed-alias');
    assert.equal(graph.resolveUid(ROOT_PHONE)?.uid, 'ROOT-000');
    assert.equal(graph.revokeAlias(c1.uid, '8801799999999').reason, 'not-found');
});

// ---------- D. resolveUidForMessage ----------

test('S25 graph D1: resolveUidForMessage — DM / গ্রুপ / LID-only / fromMe', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    graph.createPerson({ phones: ['8801700000000'], lids: ['111111111111111@lid'] });
    const dm = graph.resolveUidForMessage({ key: { remoteJid: '8801700000000@s.whatsapp.net', fromMe: false } });
    assert.equal(dm?.uid, 'USR-001');
    assert.equal(dm?.via, 'phone:8801700000000');
    const group = graph.resolveUidForMessage({
        key: { remoteJid: '120363000000000000@g.us', participant: '8801700000000@s.whatsapp.net', fromMe: false }
    });
    assert.equal(group?.uid, 'USR-001');
    const lidOnly = graph.resolveUidForMessage({ key: { remoteJid: '111111111111111@lid', fromMe: false } });
    assert.equal(lidOnly?.uid, 'USR-001');
    assert.equal(lidOnly?.via, 'lid:111111111111111@lid');
    const fromMe = graph.resolveUidForMessage(
        { key: { remoteJid: '8801700000000@s.whatsapp.net', fromMe: true } },
        { user: { id: '8801869332798@s.whatsapp.net', lid: '214401160331317@lid' } }
    );
    assert.equal(fromMe?.uid, 'ROOT-000');
    assert.equal(graph.resolveUidForMessage({ key: { remoteJid: '8801799999999@s.whatsapp.net', fromMe: false } }), null);
    assert.equal(graph.resolveUidForMessage(null), null);
    assert.equal(graph.resolveUidForMessage({}), null);
});

// ---------- E. mode + shadow tripwire + persistence ----------

test('S25 graph E1: mode — shadow ডিফল্ট; setMode বৈধতা; primary-তে কেউ ডাকে না', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    assert.equal(graph.getMode(), 'shadow');
    assert.deepEqual(graph.setMode('bogus'), { ok: false, reason: 'invalid-mode' });
    assert.equal(graph.getMode(), 'shadow');
    // setMode কাজ করে — ফ্লিপের প্রক্রিয়া D2-5-এ graphCutover.js-এ
    // (audited, Tier-0-only); এই টেস্ট শুধু যাচাই করে, পরীক্ষার পরেই
    // shadow-এ ফেরত — repo-ডিফল্ট shadow-ই থাকে।
    assert.equal(graph.setMode('primary').ok, true);
    assert.equal(graph.getMode(), 'primary');
    assert.equal(graph.setMode('shadow').ok, true);
    assert.equal(graph.getMode(), 'shadow');

    // Tripwire (D2-5): repo-র কোনো .js (tests/ ও কমেন্ট বাদে)
    // setMode('primary') ডাকে না — একটিমাত্র ব্যতিক্রম: lib/graphCutover.js-এর
    // audited requestCutover (Tier-0 + কারণ + audit-লেখা ছাড়া ফ্লিপ
    // নয়)। ব্যতিক্রমটিও পিন করা — ঠিক ১ বার, requestCutover-এর ভেতরে।
    const walk = (d) => {
        let out = [];
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            if (e.name === 'node_modules' || e.name === '.git') continue;
            const p = path.join(d, e.name);
            if (e.isDirectory()) out = out.concat(walk(p));
            else if (e.name.endsWith('.js')) out.push(p);
        }
        return out;
    };
    const files = walk(APP_ROOT).filter((f) => !f.includes(`${path.sep}tests${path.sep}`));
    const offenders = [];
    let cutoverCalls = [];
    for (const f of files) {
        const lines = fs.readFileSync(f, 'utf8').split('\n');
        for (let i = 0; i < lines.length; i++) {
            const t = lines[i].trim();
            if (t.startsWith('*') || t.startsWith('//')) continue;
            if (/setMode\(\s*['"]primary['"]\s*\)/.test(lines[i])) {
                if (path.relative(APP_ROOT, f) === path.join('lib', 'graphCutover.js')) {
                    cutoverCalls.push({ line: i + 1, text: t });
                } else {
                    offenders.push(`${path.relative(APP_ROOT, f)}: ${t}`);
                }
            }
        }
    }
    assert.deepEqual(offenders, [], 'repo-তে graphCutover.js ছাড়া setMode(primary) caller নেই');
    assert.equal(cutoverCalls.length, 1, 'graphCutover.js-এ setMode(primary) ঠিক ১ বার');
    const cutoverSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'graphCutover.js'), 'utf8');
    const reqStart = cutoverSrc.indexOf('function requestCutover');
    const reqEnd = cutoverSrc.indexOf('\nfunction rollbackToShadow', reqStart);
    // হেডার-কমেন্টেও setMode('primary') লেখা আছে — কলটি খুঁজতে
    // requestCutover-এর ভেতর থেকে শুরু করো।
    const callIdx = cutoverSrc.indexOf("setMode('primary')", reqStart);
    assert.ok(callIdx > reqStart && callIdx < reqEnd, 'একমাত্র setMode(primary) requestCutover-এর ভেতরে');
    assert.ok(fs.existsSync(path.join(APP_ROOT, 'lib', 'identityGraph.js')));
});

test('S25 graph E2: persistence — reload-এ ব্যক্তি + shadow টিকে থাকে', () => {
    const dir = freshGraphDir();
    graph.loadGraph();
    const created = graph.createPerson({ phones: ['8801700000000'], lids: ['111111111111111@lid'] });
    assert.equal(created.ok, true);
    graph._setDataDirForTests(dir); // ইন-মেমরি স্টেট ফেলে দাও
    graph.loadGraph();
    assert.equal(graph.resolveUid('8801700000000')?.uid, created.uid);
    assert.equal(graph.resolveUid('111111111111111@lid')?.uid, created.uid);
    assert.equal(graph.getMode(), 'shadow');
    assert.equal(graph.getStats().persons, 2);
});
