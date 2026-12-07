'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-3 tenant-shard tests (DUAL-READ).
 *
 * S4_tenant_shards: per-tenant isolation; key must carry tenantId;
 * path-traversal blocked ('../' can never escape); dual-read
 * tenant-first then global; writes go tenant-only (global bytes
 * untouched); lid_map merge (tenant wins per key); memoryEngine +
 * mayaCore wiring.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ts = require('../lib/tenantShards');

function tmpData() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s4sh-'));
}
function writeJson(file, obj) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
}

test('tenant id: valid ids pass, traversal/empty/slash ids rejected', () => {
    assert.equal(ts.isValidTenantId('root'), true);
    assert.equal(ts.isValidTenantId('8801869332798'), true);
    assert.equal(ts.isValidTenantId('tenant-1_x.y'), true);
    assert.equal(ts.isValidTenantId(''), false);
    assert.equal(ts.isValidTenantId('..'), false);
    assert.equal(ts.isValidTenantId('../root'), false);
    assert.equal(ts.isValidTenantId('a/b'), false);
    assert.equal(ts.isValidTenantId('a\\b'), false);
    assert.equal(ts.isValidTenantId('a b'), false);
    assert.equal(ts.isValidTenantId(null), false);
    assert.equal(ts.isValidTenantId('x'.repeat(65)), false);
});

test('shard allowlist: only listed shard names are addressable', () => {
    assert.equal(ts.isAllowedShard('lid_map.json'), true);
    assert.equal(ts.isAllowedShard('cooldowns.json'), true);
    assert.equal(ts.isAllowedShard('ai-memory/sessions.json'), true);
    assert.equal(ts.isAllowedShard('vv-vault/index.json'), true);
    assert.equal(ts.isAllowedShard('creds.json'), false);
    assert.equal(ts.isAllowedShard('../lid_map.json'), false);
    assert.equal(ts.isAllowedShard('ai-memory/../../lid_map.json'), false);
    assert.equal(ts.isAllowedShard(''), false);
});

test('shardPath: stays inside data/tenants/<id>/, throws on escape', () => {
    const base = tmpData();
    const p = ts.shardPath(base, 'root', 'lid_map.json');
    assert.equal(p, path.join(base, 'tenants', 'root', 'lid_map.json'));
    assert.equal(ts.shardPath(base, '8801', 'ai-memory/sessions.json'), path.join(base, 'tenants', '8801', 'ai-memory', 'sessions.json'));
    assert.throws(() => ts.shardPath(base, '../x', 'lid_map.json'), /invalid tenantId/);
    assert.throws(() => ts.shardPath(base, 'root', 'creds.json'), /not allowed/);
    assert.throws(() => ts.shardPath(base, 'root', '../../etc/passwd'), /not allowed/);
    fs.rmSync(base, { recursive: true, force: true });
});

test('dual-read: tenant shard wins over the global file', () => {
    const base = tmpData();
    const globalPath = path.join(base, 'lid_map.json');
    writeJson(globalPath, { '111@lid': '8801000000001' });
    writeJson(path.join(base, 'tenants', 'root', 'lid_map.json'), { '111@lid': '8801000000009', '222@lid': '8801000000002' });
    const r = ts.readJsonDual(base, 'root', 'lid_map.json', globalPath);
    assert.equal(r.source, 'tenant');
    assert.deepEqual(r.value, { '111@lid': '8801000000009', '222@lid': '8801000000002' });
    fs.rmSync(base, { recursive: true, force: true });
});

test('dual-read: missing tenant shard falls back to global; missing both -> none', () => {
    const base = tmpData();
    const globalPath = path.join(base, 'lid_map.json');
    writeJson(globalPath, { '111@lid': '8801000000001' });
    const r1 = ts.readJsonDual(base, 'root', 'lid_map.json', globalPath);
    assert.equal(r1.source, 'global');
    assert.deepEqual(r1.value, { '111@lid': '8801000000001' });
    const r2 = ts.readJsonDual(base, 'root', 'lid_map.json', path.join(base, 'nope.json'));
    assert.equal(r2.source, 'none');
    assert.equal(r2.value, null);
    const r3 = ts.readJsonDual(base, '../x', 'lid_map.json', globalPath);
    assert.equal(r3.source, 'none');
    fs.rmSync(base, { recursive: true, force: true });
});

test('dual-read: corrupt tenant shard falls back to global (never crashes)', () => {
    const base = tmpData();
    const globalPath = path.join(base, 'lid_map.json');
    writeJson(globalPath, { '111@lid': '8801000000001' });
    const tenantPath = path.join(base, 'tenants', 'root', 'lid_map.json');
    fs.mkdirSync(path.dirname(tenantPath), { recursive: true });
    fs.writeFileSync(tenantPath, '{torn json', 'utf8');
    const r = ts.readJsonDual(base, 'root', 'lid_map.json', globalPath);
    assert.equal(r.source, 'global');
    assert.deepEqual(r.value, { '111@lid': '8801000000001' });
    fs.rmSync(base, { recursive: true, force: true });
});

test('write: goes to the tenant shard ONLY — global bytes untouched', () => {
    const base = tmpData();
    const globalPath = path.join(base, 'cooldowns.json');
    writeJson(globalPath, { a: 1 });
    const before = fs.readFileSync(globalPath, 'utf8');
    assert.equal(ts.writeJsonTenant(base, 'root', 'cooldowns.json', { a: 2, b: 3 }), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(base, 'tenants', 'root', 'cooldowns.json'), 'utf8')), { a: 2, b: 3 });
    assert.equal(fs.readFileSync(globalPath, 'utf8'), before);
    assert.equal(ts.writeJsonTenant(base, '../x', 'cooldowns.json', {}), false);
    assert.equal(ts.writeJsonTenant(base, 'root', 'creds.json', {}), false);
    assert.equal(ts.writeJsonTenant(base, 'root', 'cooldowns.json', null), false);
    fs.rmSync(base, { recursive: true, force: true });
});

test('lid_map merge: global base + tenant overlay (tenant wins per key)', () => {
    const base = tmpData();
    writeJson(path.join(base, 'tenants', 'root', 'lid_map.json'), { '111@lid': '8801000000009' });
    const merged = ts.readLidMapDual(base, 'root', { '111@lid': '8801000000001', '222@lid': '8801000000002' });
    assert.equal(merged.source, 'tenant');
    assert.deepEqual(merged.map, { '111@lid': '8801000000009', '222@lid': '8801000000002' });
    const noShard = ts.readLidMapDual(base, 'other', { '111@lid': '8801000000001' });
    assert.equal(noShard.source, 'global');
    assert.deepEqual(noShard.map, { '111@lid': '8801000000001' });
    fs.rmSync(base, { recursive: true, force: true });
});

test('isolation: two tenants have separate shard files', () => {
    const base = tmpData();
    ts.writeJsonTenant(base, 'aaa', 'lid_map.json', { '1@lid': '8801000000001' });
    ts.writeJsonTenant(base, 'bbb', 'lid_map.json', { '1@lid': '8801000000002' });
    assert.deepEqual(ts.readJsonDual(base, 'aaa', 'lid_map.json', null).value, { '1@lid': '8801000000001' });
    assert.deepEqual(ts.readJsonDual(base, 'bbb', 'lid_map.json', null).value, { '1@lid': '8801000000002' });
    assert.deepEqual(ts.listShards(base, 'aaa'), ['lid_map.json']);
    assert.deepEqual(ts.listShards(base, 'bbb'), ['lid_map.json']);
    assert.deepEqual(ts.listShards(base, 'ccc'), []);
    fs.rmSync(base, { recursive: true, force: true });
});

test('memoryEngine: tenant ai-memory dual-read (tenant overlay wins per chat)', () => {
    const { MemoryEngine } = require('../lib/memoryEngine');
    const base = tmpData();
    const dataDir = path.join(base, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const eng = new MemoryEngine({
        profilesFile: path.join(dataDir, 'memory_profiles.json'),
        sessionsFile: path.join(dataDir, 'memory_sessions.json'),
        missedDigestFile: path.join(dataDir, 'missed_digest.json')
    });
    // Global sessions file has chatA; tenant shard overlays chatA + adds chatB.
    writeJson(path.join(dataDir, 'memory_sessions.json'), { chatA: { turns: [] }, chatC: { turns: [] } });
    writeJson(path.join(dataDir, 'tenants', 'root', 'ai-memory', 'sessions.json'), { chatA: { turns: [{ t: 'tenant' }] }, chatB: { turns: [] } });
    const res = eng.loadTenantAiMemory('root', { baseDir: dataDir });
    assert.equal(res.source, 'tenant');
    assert.deepEqual(Object.keys(res.sessions).sort(), ['chatA', 'chatB']);
    assert.equal(res.sessions.chatA.turns[0].t, 'tenant');
    // No shard -> global fallback.
    const res2 = eng.loadTenantAiMemory('other', { baseDir: dataDir });
    assert.equal(res2.source, 'global');
    assert.deepEqual(Object.keys(res2.sessions).sort(), ['chatA', 'chatC']);
    assert.equal(eng.getTenantAiMemoryPath('root', { baseDir: dataDir }), path.join(dataDir, 'tenants', 'root', 'ai-memory'));
    fs.rmSync(base, { recursive: true, force: true });
});

test('mayaCore: resolveLidForTenant dual-reads the lid_map shard', () => {
    const core = require('../lib/mayaCore');
    assert.equal(typeof core.resolveLidForTenant, 'function');
    const base = tmpData();
    writeJson(path.join(base, 'tenants', 'root', 'lid_map.json'), { '999@lid': '8801000000009' });
    const r = core.resolveLidForTenant('root', '999@lid', { baseDir: base, globalLidMap: { '999@lid': '8801000000001', '888@lid': '8801000000008' } });
    assert.equal(r, '8801000000009'); // tenant wins
    const r2 = core.resolveLidForTenant('root', '888@lid', { baseDir: base, globalLidMap: { '888@lid': '8801000000008' } });
    assert.equal(r2, '8801000000008'); // global fallback
    const r3 = core.resolveLidForTenant('root', '777@lid', { baseDir: base, globalLidMap: {} });
    assert.equal(r3, '');
    fs.rmSync(base, { recursive: true, force: true });
});

test('wiring: memoryEngine load() overlays the root tenant shard; mayaCore resolvePhone takes tenantId', () => {
    const memSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'memoryEngine.js'), 'utf8');
    const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaCore.js'), 'utf8');
    assert.match(memSrc, /tenantShards/);
    assert.match(memSrc, /loadTenantAiMemory/);
    assert.match(coreSrc, /tenantShards/);
    assert.match(coreSrc, /resolveLidForTenant/);
    assert.match(coreSrc, /resolvePhone\(jidOrNum = '', message = null, tenantId/);
});
