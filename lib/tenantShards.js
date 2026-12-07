'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-3 per-tenant shards (DUAL-READ phase).
 *
 * Every tenant gets its own directory under data/tenants/<tenantId>/:
 *   vv-vault/            (view-once vault shard)
 *   ai-memory/           (sessions.json + profiles.json shard)
 *   cooldowns.json
 *   lid_map.json
 *   toggles.json / group_settings.json / profile.json (later steps)
 *
 * DUAL-READ PHASE (this step): reads check the tenant shard FIRST
 * and fall back to the global file; writes go to the tenant shard
 * ONLY. Global files are NEVER deleted, never overwritten by this
 * module — the global file stays the fallback forever in this phase.
 *
 * Path safety: tenant ids must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
 * and shard names must be on the allowlist below; every resolved path
 * is verified to stay inside the tenants root (a '../' can never
 * escape it). Invalid id/name -> throw (programmer error) for
 * shardPath(), false/null for the safe read/write wrappers.
 *
 * Functions:
 *  - isValidTenantId(id) / isAllowedShard(name).
 *  - shardPath(baseDir, tenantId, shardName): absolute path (throws
 *      on invalid id/name or escape).
 *  - shardDir(baseDir, tenantId): the tenant directory.
 *  - readJsonDual(baseDir, tenantId, shardName, globalPath):
 *      { value, source: 'tenant' | 'global' | 'none' }.
 *  - writeJsonTenant(baseDir, tenantId, shardName, value): boolean
 *      (atomic tmp+rename; tenant only).
 *  - readLidMapDual(baseDir, tenantId, globalLidMap): merged map —
 *      global base + tenant overlay (tenant wins per key) — plus the
 *      source ('tenant' when the shard exists, else 'global').
 *  - listShards(baseDir, tenantId): existing shard names.
 */

const fs = require('fs');
const path = require('path');

const TENANTS_DIRNAME = 'tenants';
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// Allowlist of shard paths (relative to the tenant dir). Anything else
// is rejected — no arbitrary file can be addressed through a shard.
const ALLOWED_SHARDS = Object.freeze([
    'cooldowns.json',
    'lid_map.json',
    'toggles.json',
    'group_settings.json',
    'profile.json',
    'ai-memory/sessions.json',
    'ai-memory/profiles.json',
    'vv-vault/index.json'
]);

function isValidTenantId(id) {
    return typeof id === 'string' && TENANT_ID_RE.test(id) && id !== '.' && id !== '..';
}

function isAllowedShard(name) {
    return typeof name === 'string' && ALLOWED_SHARDS.includes(name);
}

function tenantsRoot(baseDir) {
    const base = baseDir || path.join(process.cwd(), 'data');
    return path.resolve(base, TENANTS_DIRNAME);
}

function shardDir(baseDir, tenantId) {
    if (!isValidTenantId(tenantId)) throw new Error('shardDir: invalid tenantId');
    return path.join(tenantsRoot(baseDir), tenantId);
}

function shardPath(baseDir, tenantId, shardName) {
    if (!isValidTenantId(tenantId)) throw new Error('shardPath: invalid tenantId');
    if (!isAllowedShard(shardName)) throw new Error(`shardPath: shard not allowed: ${shardName}`);
    const root = tenantsRoot(baseDir);
    const resolved = path.resolve(root, tenantId, shardName);
    // Escape-proof: the resolved path must stay under tenants/<id>/.
    const prefix = path.join(root, tenantId) + path.sep;
    if (resolved !== path.join(root, tenantId) && !resolved.startsWith(prefix)) {
        throw new Error('shardPath: path escapes the tenant directory');
    }
    return resolved;
}

function _readJsonObject(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch {
        return null;
    }
}

function _writeAtomic(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        try { const fd = fs.openSync(tmp, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {}
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

/**
 * Dual-read: tenant shard first, global file second, none third.
 * Never throws for missing/invalid files.
 */
function readJsonDual(baseDir, tenantId, shardName, globalPath) {
    if (!isValidTenantId(tenantId) || !isAllowedShard(shardName)) {
        return { value: null, source: 'none' };
    }
    let tenantPath = null;
    try { tenantPath = shardPath(baseDir, tenantId, shardName); } catch { return { value: null, source: 'none' }; }
    const tenantValue = _readJsonObject(tenantPath);
    if (tenantValue !== null) return { value: tenantValue, source: 'tenant' };
    if (globalPath) {
        const globalValue = _readJsonObject(globalPath);
        if (globalValue !== null) return { value: globalValue, source: 'global' };
    }
    return { value: null, source: 'none' };
}

/**
 * Write to the tenant shard ONLY (atomic). Global files are never
 * touched. Returns false on invalid id/name or write failure.
 */
function writeJsonTenant(baseDir, tenantId, shardName, value) {
    if (!isValidTenantId(tenantId) || !isAllowedShard(shardName)) return false;
    if (!value || typeof value !== 'object') return false;
    let target = null;
    try { target = shardPath(baseDir, tenantId, shardName); } catch { return false; }
    try {
        return _writeAtomic(target, JSON.stringify(value, null, 2));
    } catch {
        return false;
    }
}

/**
 * Merged LID map: global base + tenant overlay (tenant wins per key).
 * Returns { map, source } — source 'tenant' when the shard exists.
 */
function readLidMapDual(baseDir, tenantId, globalLidMap) {
    const base = (globalLidMap && typeof globalLidMap === 'object') ? { ...globalLidMap } : {};
    const res = readJsonDual(baseDir, tenantId, 'lid_map.json', null);
    if (res.source !== 'tenant') return { map: base, source: 'global' };
    return { map: { ...base, ...res.value }, source: 'tenant' };
}

function listShards(baseDir, tenantId) {
    if (!isValidTenantId(tenantId)) return [];
    const dir = shardDir(baseDir, tenantId);
    const found = [];
    for (const name of ALLOWED_SHARDS) {
        try { if (fs.existsSync(path.join(dir, name))) found.push(name); } catch {}
    }
    return found;
}

module.exports = {
    TENANTS_DIRNAME,
    ALLOWED_SHARDS,
    isValidTenantId,
    isAllowedShard,
    tenantsRoot,
    shardDir,
    shardPath,
    readJsonDual,
    writeJsonTenant,
    readLidMapDual,
    listShards
};
