'use strict';
/**
 * Maya Stage 3 Phase A — A3: tenant store ইন্টারফেস (auth/config/me)
 * (plan §3.1 N-3, §5 K-7 + PA-9, §6 A3 row).
 *
 * Verifies:
 *  T1 tenantId বাধ্যতামূলক (missing/empty/unsafe -> throw; কখনো নীরব
 *     root-ডিফল্ট নয়) — তিন namespace-এই।
 *  T2 cross-tenant isolation (A-র ফাইল B পড়তে পারে না; allowlist ছাড়া
 *     cross-tenant read প্রত্যাখ্যাত; root + allowlist-এ শুধু metadata,
 *     content কখনো নয়)।
 *  T3 namespace আলাদা (auth/config/me একে অপরের ফাইল ছোঁয় না)।
 *  T4 containment (`../` / absolute / unsafe key -> throw; TMP-র বাইরে
 *     বা tenant-রুটের বাইরে কোনো ফাইল তৈরি হয় না)।
 *  T5 পুরোনো পথ অপরিবর্তিত — রিগ্রেশন: tenantStateStore/tenantManager
 *     আগের মতোই কাজ করে (একই আচরণ/বাইট), আর tenantStore-এর লেখা পুরোনো
 *     ফাইল ছোঁয় না; কোনো মাইগ্রেশন নয় (data/group_modes.json তৈরি হয় না)।
 *  T6 envelope-সহ round-trip + auth পাথ/চুক্তি।
 *  T7 listTenants — শুধু root, শুধু নাম (metadata)।
 *  T8 re-scan — tenantStore-এ দ্বিতীয় tmp+rename কপি নেই, tenantManager
 *     require নেই (শুধু fs/path + mayaAtomicStore)।
 *
 * Plain node:test + node:assert/strict. tmpDir isolation — cwd শুরুতেই
 * TMP-তে নিয়ে তারপর মডিউল require করা হয় (tenantManager-এর
 * TENANTS_ROOT_DIR লোড-সময়ে cwd থেকে বাঁধা হয়), আর after()-এ S6
 * প্যাটার্নে cwd আগে WORK-এ ফিরিয়ে তারপর TMP মোছা হয় (নইলে রানার hang)।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const after = require('node:test').after;

const WORK = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-a3-'));

// cwd TMP-তে নিয়ে তারপর require — সব tenant-পাথ TMP/data/tenants/-এ যায়।
process.chdir(TMP);

const tenantStore = require('../lib/tenantStore');
const tenantManager = require('../lib/tenantManager');
const tenantStateStore = require('../lib/tenantStateStore');
const TENANT_STORE_SRC = fs.readFileSync(path.join(WORK, 'lib', 'tenantStore.js'), 'utf8');

after(() => {
    // S6 pattern: cwd আগে WORK-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে ফেললে
    // node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(WORK); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

const { authStore, configStore, meStore } = tenantStore;

const TENANT_A = '19990000011';
const TENANT_B = '19990000022';
const TENANT_C = '19990000033';

function sockFor(phone) {
    return { user: { id: `${phone}:1@s.whatsapp.net` } };
}

function listAllFiles(dir) {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...listAllFiles(p));
        else out.push(p);
    }
    return out.sort();
}

// gitignored regenerable runtime ফাইল — tenantStore-এর লেখা নয়; with-deps
// পরিবেশে tenantManager-এর dependency-চেইন লোড-সময়ে এগুলো তৈরি করে
// (no-deps পরিবেশে ওই require ব্যর্থ হয়ে ফাইল তৈরি হয় না — তাই T4/T5-এর
// "data/-এর বাইরে কিছু নেই" যাচাই শুধু tenant-ডেটাতেই সীমাবদ্ধ রাখতে হয়)।
const REGENERABLE_DATA_FILES = new Set([
    'knowledge.json', 'userGroupData.json', 'voice_prefs.json', 'buttonTokenSecret.json'
]);

// data/tenants/-এর ভেতরে শুধু প্রত্যাশিত tenant-দের ফাইল, আর data/-এর
// সরাসরি নিচে শুধু regenerable runtime ফাইল — এর বাইরে কিছু থাকলে
// tenantStore containment ভেঙেছে।
function unexpectedDataFiles(expectedTenantIds) {
    const bad = [];
    for (const f of listAllFiles(path.join(TMP, 'data'))) {
        const rel = path.relative(path.join(TMP, 'data'), f);
        const parts = rel.split(path.sep);
        if (parts[0] === 'tenants') {
            if (!expectedTenantIds.includes(parts[1])) bad.push(f);
        } else if (parts.length === 1 && REGENERABLE_DATA_FILES.has(parts[0])) {
            // regenerable runtime ফাইল — tenantStore-এর লেখা নয়, অনুমোদিত।
        } else {
            bad.push(f);
        }
    }
    return bad;
}

// ---------------------------------------------------------------- T1
test('T1: tenantId বাধ্যতামূলক — missing/empty/unsafe -> throw', () => {
    const badIds = [undefined, null, '', ' ', '.', '..', 'unknown', '../evil', 'a/b', 'a\\b', 123, {}, 'a b!'];
    for (const bad of badIds) {
        assert.throws(() => configStore.getPath(bad), /tenantId/, `getPath(${JSON.stringify(bad)}) throw করেনি`);
        assert.throws(() => configStore.readConfig(bad), /tenantId/);
        assert.throws(() => configStore.writeConfig(bad, {}), /tenantId/);
        assert.throws(() => configStore.getConfig(bad, 'k', null), /tenantId/);
        assert.throws(() => configStore.setConfig(bad, 'k', 1), /tenantId/);
        assert.throws(() => meStore.getPath(bad), /tenantId/);
        assert.throws(() => meStore.readMe(bad), /tenantId/);
        assert.throws(() => authStore.getPath(bad), /tenantId/);
        assert.throws(() => authStore.writeAuth(bad, {}), /tenantId/);
        assert.throws(() => tenantStore.getTenantRoot(bad), /tenantId/);
        assert.throws(() => tenantStore.readCrossTenantMeta(bad, TENANT_A, { allowlist: [TENANT_A] }), /tenantId/);
        assert.throws(() => tenantStore.listTenants(bad), /tenantId/);
    }
    // বৈধ tenantId-তে throw নয় — পাথে সবসময় tenantId থাকে।
    assert.ok(configStore.getPath(TENANT_A).includes(path.join('tenants', TENANT_A)));
    assert.ok(meStore.getPath(TENANT_A).includes(path.join('tenants', TENANT_A)));
    assert.ok(authStore.getPath(TENANT_A).includes(path.join('tenants', TENANT_A)));
    assert.equal(tenantStore.resetForTests(), true);
});

// ---------------------------------------------------------------- T2
test('T2: cross-tenant isolation — A-র ফাইল B পড়তে পারে না; allowlist ছাড়া read নয়', () => {
    assert.equal(configStore.setConfig(TENANT_A, 'secret', 'A-only-value'), true);
    assert.equal(configStore.setConfig(TENANT_A, 'theme', 'dark'), true);

    // B নিজের নামে A-র কিছু পড়তে পারে না (null/fallback-ই ফেরে)।
    assert.equal(configStore.readConfig(TENANT_B), null);
    assert.equal(configStore.getConfig(TENANT_B, 'secret', null), null);
    assert.equal(configStore.getConfig(TENANT_B, 'secret', 'fb'), 'fb');

    // পাথ আলাদা — B-র পাথে A-র tenantId নেই, A-র পাথে B-র নেই।
    assert.ok(!configStore.getPath(TENANT_B).includes(TENANT_A));
    assert.ok(configStore.getPath(TENANT_A).includes(TENANT_A));

    // Cross-tenant read: অ-root requester -> throw।
    assert.throws(
        () => tenantStore.readCrossTenantMeta(TENANT_B, TENANT_A, { allowlist: [TENANT_A] }),
        /শুধু root/
    );
    // root, কিন্তু allowlist নেই / target নেই -> throw।
    assert.throws(() => tenantStore.readCrossTenantMeta('root', TENANT_A), /allowlist/);
    assert.throws(() => tenantStore.readCrossTenantMeta('root', TENANT_A, { allowlist: [] }), /allowlist/);
    assert.throws(
        () => tenantStore.readCrossTenantMeta('root', TENANT_A, { allowlist: [TENANT_B] }),
        /allowlist/
    );

    // root + স্পষ্ট allowlist -> শুধু metadata, content কখনো নয়।
    const meta = tenantStore.readCrossTenantMeta('root', TENANT_A, { allowlist: [TENANT_A] });
    assert.equal(meta.tenantId, TENANT_A);
    assert.equal(meta.namespaces.config.exists, true);
    assert.ok(meta.namespaces.config.sizeBytes > 0);
    assert.ok(meta.namespaces.config.mtimeMs > 0);
    assert.equal(meta.namespaces.auth.exists, false);
    assert.equal(meta.namespaces.me.exists, false);
    assert.ok(!JSON.stringify(meta).includes('A-only-value'), 'metadata-তে content লিক হয়েছে');

    // listTenants: অ-root -> throw; root -> শুধু নাম।
    assert.throws(() => tenantStore.listTenants(TENANT_A), /শুধু root/);
    const list = tenantStore.listTenants('root');
    assert.ok(list.includes(TENANT_A), 'root-তালিকায় A নেই');
    assert.ok(list.every((t) => typeof t === 'string'));
    assert.ok(!JSON.stringify(list).includes('A-only-value'));
});

// ---------------------------------------------------------------- T3
test('T3: namespace আলাদা — auth/config/me একে অপরের ফাইল ছোঁয় না', () => {
    assert.equal(configStore.setConfig(TENANT_C, 'theme', 'dark'), true);
    assert.equal(meStore.setMe(TENANT_C, 'displayName', 'Tester'), true);
    assert.equal(authStore.writeAuth(TENANT_C, { credsVersion: 1 }), true);

    const cfgPath = configStore.getPath(TENANT_C);
    const mePath = meStore.getPath(TENANT_C);
    const authPath = authStore.getPath(TENANT_C);
    assert.notEqual(cfgPath, mePath);
    assert.notEqual(cfgPath, authPath);
    assert.notEqual(mePath, authPath);
    assert.ok(cfgPath.endsWith(path.join('config', 'settings.json')));
    assert.ok(mePath.endsWith(path.join('me', 'profile.json')));
    assert.ok(authPath.endsWith(path.join('auth', 'creds.json')));

    // প্রতিটি ফাইলে শুধু নিজের namespace-এর ডেটা।
    assert.deepEqual(configStore.readConfig(TENANT_C), { theme: 'dark' });
    assert.deepEqual(meStore.readMe(TENANT_C), { displayName: 'Tester' });
    assert.deepEqual(authStore.readAuth(TENANT_C), { credsVersion: 1 });
    const cfgRaw = fs.readFileSync(cfgPath, 'utf8');
    assert.ok(!cfgRaw.includes('displayName'), 'config ফাইলে me-ডেটা ঢুকেছে');
    assert.ok(!cfgRaw.includes('credsVersion'), 'config ফাইলে auth-ডেটা ঢুকেছে');

    // এক namespace-এ লেখা অন্য namespace-এর ফাইলের বাইট বদলায় না।
    const meBefore = fs.readFileSync(mePath, 'utf8');
    const authBefore = fs.readFileSync(authPath, 'utf8');
    assert.equal(configStore.setConfig(TENANT_C, 'lang', 'bn'), true);
    assert.equal(fs.readFileSync(mePath, 'utf8'), meBefore, 'config লেখায় me ফাইল বদলে গেছে');
    assert.equal(fs.readFileSync(authPath, 'utf8'), authBefore, 'config লেখায় auth ফাইল বদলে গেছে');
});

// ---------------------------------------------------------------- T4
test('T4: containment — `../` / absolute / unsafe key -> throw; বাইরে লেখা নয়', () => {
    assert.throws(() => tenantStore.resolveTenantPath(TENANT_A, '../escape.json'), /traversal|containment/);
    assert.throws(() => tenantStore.resolveTenantPath(TENANT_A, 'a/../../escape.json'), /traversal|containment/);
    assert.throws(() => tenantStore.resolveTenantPath(TENANT_A, '/abs/escape.json'), /absolute/);
    assert.throws(() => tenantStore.resolveTenantPath(TENANT_A, ''), /relPath/);
    assert.throws(() => configStore.setConfig(TENANT_A, '../evil', 1), /unsafe key/);
    assert.throws(() => configStore.setConfig(TENANT_A, 'a/b', 1), /unsafe key/);
    assert.throws(() => configStore.setConfig(TENANT_A, '', 1), /key/);
    assert.throws(() => meStore.setMe(TENANT_A, '..', 1), /unsafe key/);
    assert.throws(() => configStore.writeConfig('../evil', {}), /tenantId/);

    // TMP-র বাইরে / tenant-রুটের বাইরে কিছু লেখা হয়নি।
    assert.ok(!fs.existsSync(path.join(TMP, 'escape.json')), 'containment ভেঙে TMP-রুটে লেখা হয়েছে');
    assert.ok(!fs.existsSync(path.join(TMP, 'data', 'escape.json')));
    assert.deepEqual(
        unexpectedDataFiles([TENANT_A, TENANT_C]),
        [],
        'tenantStore data/tenants-এর বাইরে বা অন্য tenant-এর ঘরে লিখেছে'
    );
});

// ---------------------------------------------------------------- T5
test('T5: পুরোনো পথ অপরিবর্তিত — tenantStateStore/tenantManager রিগ্রেশন', () => {
    const phone = '19990000097';
    const sock = sockFor(phone);
    const gid = '1212121212-121@g.us';
    const statePath = path.join(TMP, 'data', 'tenants', phone, 'state.json');
    const profilePath = path.join(TMP, 'data', 'tenants', phone, 'profile.json');

    // tenantStateStore আগের মতোই কাজ করে: group-mode + publicMode।
    assert.equal(tenantStateStore.setGroupMode(sock, gid, 'off', 'T5'), true);
    assert.equal(tenantStateStore.getEffectiveGroupMode(sock, gid), 'off');
    assert.equal(tenantStateStore.setPublicMode(sock, false), false);
    assert.equal(tenantStateStore.getPublicMode(sock), false);
    assert.equal(tenantStateStore.getTrackedGroupCount(sock), 1);

    // state.json-এর byte-আকৃতি legacy (envelope নয় — version/payload কী নেই)।
    const stateBytes = fs.readFileSync(statePath, 'utf8');
    const stateParsed = JSON.parse(stateBytes);
    assert.equal(stateBytes, JSON.stringify(stateParsed, null, 2), 'state.json byte-আকৃতি বদলে গেছে');
    assert.equal(stateParsed.version, undefined);
    assert.equal(stateParsed.payload, undefined);
    assert.equal(stateParsed.publicMode, false);
    assert.equal(stateParsed.groupModes.groups[gid].mode, 'off');

    // tenantManager আগের মতোই: profile round-trip + atomicWriteJson byte-আকৃতি।
    const profile = tenantManager.getOrCreateProfile(sock);
    assert.equal(profile.tenantId, phone);
    assert.deepEqual(tenantManager.readJsonSafe(profilePath, null), profile);
    const legacyFile = path.join(TMP, 'legacy.json');
    const legacyData = { name: 'a', n: 1 };
    assert.equal(tenantManager.atomicWriteJson(legacyFile, legacyData), true);
    assert.equal(fs.readFileSync(legacyFile, 'utf8'), JSON.stringify(legacyData, null, 2));

    // tenantStore অন্য tenant-এ লিখলেও পুরোনো ফাইলের বাইট একটুও বদলায় না।
    const stateBefore = fs.readFileSync(statePath, 'utf8');
    const profileBefore = fs.readFileSync(profilePath, 'utf8');
    assert.equal(configStore.setConfig('19990000096', 'theme', 'dark'), true);
    assert.equal(meStore.setMe('19990000096', 'displayName', 'X'), true);
    assert.equal(authStore.writeAuth('19990000096', { credsVersion: 1 }), true);
    assert.equal(fs.readFileSync(statePath, 'utf8'), stateBefore, 'tenantStore পুরোনো state.json ছুঁয়েছে');
    assert.equal(fs.readFileSync(profilePath, 'utf8'), profileBefore, 'tenantStore পুরোনো profile.json ছুঁয়েছে');

    // কোনো মাইগ্রেশন নয় — legacy data/group_modes.json তৈরি হয় না, আর
    // tenantStore-এর ফাইল শুধু প্রত্যাশিত tenant-দের ঘরে থাকে।
    assert.ok(!fs.existsSync(path.join(TMP, 'data', 'group_modes.json')), 'মাইগ্রেশন: group_modes.json তৈরি হয়েছে');
    assert.deepEqual(
        unexpectedDataFiles([TENANT_A, TENANT_C, '19990000097', '19990000096']),
        [],
        'অপ্রত্যাশিত ফাইল তৈরি হয়েছে'
    );
});

// ---------------------------------------------------------------- T6
test('T6: envelope-সহ round-trip + auth পাথ/চুক্তি', () => {
    assert.equal(configStore.setConfig(TENANT_B, 'theme', 'light'), true);
    const raw = JSON.parse(fs.readFileSync(configStore.getPath(TENANT_B), 'utf8'));
    assert.equal(raw.version, 1);
    assert.equal(raw.tenantId, TENANT_B);
    assert.equal(typeof raw.updatedAt, 'number');
    assert.ok(raw.updatedAt > 0);
    assert.deepEqual(raw.payload, { theme: 'light' });
    // পড়ায় envelope খুলে শুধু payload ফেরে।
    assert.deepEqual(configStore.readConfig(TENANT_B), { theme: 'light' });
    assert.equal(configStore.getConfig(TENANT_B, 'theme', null), 'light');
    assert.equal(configStore.getConfig(TENANT_B, 'missing', 'fb'), 'fb');

    // auth: পাথ + write/read চুক্তি; non-object লেখা প্রত্যাখ্যাত।
    assert.ok(authStore.getPath(TENANT_B).endsWith(path.join('auth', 'creds.json')));
    assert.equal(authStore.readAuth(TENANT_B), null);
    assert.equal(authStore.writeAuth(TENANT_B, { token: 'abc' }), true);
    assert.deepEqual(authStore.readAuth(TENANT_B), { token: 'abc' });
    assert.throws(() => authStore.writeAuth(TENANT_B, 'nope'), /অবজেক্ট/);
    assert.throws(() => authStore.writeAuth(TENANT_B, null), /অবজেক্ট/);
    assert.throws(() => configStore.writeConfig(TENANT_B, [1, 2]), /অবজেক্ট/);
    assert.throws(() => meStore.writeMe(TENANT_B, 'nope'), /অবজেক্ট/);

    // getTenantRoot — tenant-রুটই, কখনো অন্য tenant-এর রুট নয়।
    assert.equal(tenantStore.getTenantRoot(TENANT_B), path.join(TMP, 'data', 'tenants', TENANT_B));
});

// ---------------------------------------------------------------- T7
test('T7: listTenants — শুধু root, শুধু নাম (metadata)', () => {
    const list = tenantStore.listTenants('root');
    for (const t of [TENANT_A, TENANT_B, TENANT_C, '19990000097', '19990000096']) {
        assert.ok(list.includes(t), `তালিকায় ${t} নেই`);
    }
    assert.deepEqual(list, [...list].sort(), 'তালিকা সাজানো নয়');
    assert.ok(list.every((t) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(t)));
});

// ---------------------------------------------------------------- T8
test('T8: re-scan — দ্বিতীয় tmp+rename কপি নেই, tenantManager require নেই', () => {
    assert.ok(!TENANT_STORE_SRC.includes('renameSync'), 'tenantStore-এ renameSync কপি আছে');
    assert.ok(!TENANT_STORE_SRC.includes('.tmp'), 'tenantStore-এ tmp-নাম প্যাটার্ন আছে');
    assert.ok(!/require\(['"]\.\/tenantManager['"]\)/.test(TENANT_STORE_SRC), 'tenantStore tenantManager require করে');
    assert.ok(!/require\(['"]\.\/sessionManager['"]\)/.test(TENANT_STORE_SRC), 'tenantStore sessionManager require করে');
    assert.ok(!/require\(['"]\.\/main/.test(TENANT_STORE_SRC), 'tenantStore main require করে');
    assert.match(TENANT_STORE_SRC, /require\('\.\/mayaAtomicStore'\)/);
    assert.match(TENANT_STORE_SRC, /writeTenantJson/);
    assert.ok(!TENANT_STORE_SRC.includes('getTenantDataPath'), 'tenantStore getTenantDataPath-এর ওপর ভরসা করে');
});
