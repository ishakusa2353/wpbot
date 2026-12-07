'use strict';
/**
 * Maya D7-2 (§7, Q18) — config-only safe backup.
 * =====================================================
 *
 * APPROVED RULE (Prime, 2026-11-30 00:28, Q18): `.backup` is config-only
 * safe; `.backup full` is Tier-0 LOCAL-ONLY and must NEVER send secrets
 * or creds to Telegram/webhook. This module contains NO network code at
 * all — no network calls of any kind; it only
 * writes a local `.json.gz` under `data/backups/`. (Test asserts zero
 * fetch calls + one negative assertion per never-list item.)
 *
 * Allowlist (plan §3.5, config-only):
 *   data/autoStatus.json, data/autoread.json, data/autotyping.json,
 *   data/anticall.json, data/pmblocker.json, data/antidelete.json,
 *   data/antibot.json, data/messageCount.json, data/userGroupData.json,
 *   data/tenants/<id>/toggles.json, data/tenants/<id>/group_settings.json
 *
 * Never-list (never in ANY backup this module builds):
 *   .env*, session/**, sessions/**, .mahiru-backup/**,
 *   data/buttonTokenSecret.json, data/tenants/<id>/auth/ (any depth),
 *   data/maya_error_reports.json, data/voice_prefs.json,
 *   data/dynamic_owners.json, vv_vault/**, data/vv_vault/**,
 *   data/backups/**, *.tmp, *.bak, *.corrupt-*, baileys_store.json
 *
 * Envelope: JSON { meta, files: { rel: { raw, mtimeMs } } } gzipped.
 * Restore mtime-guard: a file is restored ONLY if the backup copy is
 * NEWER than the live file (stale backup never overwrites newer live
 * config). Restore also re-checks allowlist + never-list per entry.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ALLOWLIST_FILES = new Set([
    'data/autoStatus.json',
    'data/autoread.json',
    'data/autotyping.json',
    'data/anticall.json',
    'data/pmblocker.json',
    'data/antidelete.json',
    'data/antibot.json',
    'data/messageCount.json',
    'data/userGroupData.json'
]);
const TENANT_ALLOW_RX = /^data\/tenants\/[^/]+\/(toggles\.json|group_settings\.json)$/;

const NEVER_CHECKS = [
    (rel) => path.basename(rel).startsWith('.env') || rel.startsWith('.env'),
    (rel) => rel === 'session' || rel.startsWith('session/') || rel === 'sessions' || rel.startsWith('sessions/'),
    (rel) => rel === '.mahiru-backup' || rel.startsWith('.mahiru-backup/'),
    (rel) => rel === 'data/buttonTokenSecret.json',
    (rel) => rel.startsWith('data/tenants/') && rel.includes('/auth/'),
    (rel) => rel === 'data/maya_error_reports.json',
    // মেগা-ল্যান্ডিং M5 W7 (Q18) — maya_webhooks.json-এ HMAC secret থাকে;
    // config-only কিংবা full — কোনো ব্যাকআপেই কখনো যাবে না।
    (rel) => rel.endsWith('maya_webhooks.json'),
    (rel) => rel === 'data/voice_prefs.json',
    (rel) => rel === 'data/dynamic_owners.json',
    (rel) => rel === 'vv_vault' || rel.startsWith('vv_vault/') || rel === 'data/vv_vault' || rel.startsWith('data/vv_vault/'),
    (rel) => rel === 'data/backups' || rel.startsWith('data/backups/'),
    (rel) => rel.endsWith('.tmp') || rel.endsWith('.bak') || path.basename(rel).includes('.corrupt-'),
    (rel) => rel === 'baileys_store.json'
];

function normRel(p) {
    return String(p || '').split(path.sep).join('/');
}

function isNeverListed(rel) {
    const r = normRel(rel);
    return NEVER_CHECKS.some((fn) => { try { return fn(r); } catch { return false; } });
}

function isAllowlisted(rel) {
    const r = normRel(rel);
    if (isNeverListed(r)) return false;
    if (ALLOWLIST_FILES.has(r)) return true;
    return TENANT_ALLOW_RX.test(r);
}

let _rootOverride = null;
function setRootDirForTests(dir) {
    _rootOverride = dir ? String(dir) : null;
    return true;
}
function _rootDir(rootDir) {
    return rootDir || _rootOverride || process.cwd();
}

function _dhakaStamp(nowMs) {
    const d = new Date(Number(nowMs || Date.now()) + 6 * 60 * 60 * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
        '-' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds());
}

function _writeEnvelope(root, destDir, kind, prefix, files, nowMs) {
    const dir = destDir || path.join(root, 'data', 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = _dhakaStamp(nowMs);
    const fileName = prefix + '-' + stamp + '.json.gz';
    const envelope = {
        meta: { kind, createdAt: new Date(Number(nowMs || Date.now())).toISOString(), dhakaStamp: stamp, files: Object.keys(files).length },
        files
    };
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(envelope), 'utf8'), { level: 9 });
    const file = path.join(dir, fileName);
    fs.writeFileSync(file, gz);
    return {
        ok: true, file, fileName, bytes: gz.length,
        sha256: crypto.createHash('sha256').update(gz).digest('hex'),
        files: Object.keys(files).map((rel) => ({ rel, bytes: Buffer.byteLength(files[rel].raw, 'utf8') }))
    };
}

function _readEntry(root, rel) {
    const full = path.join(root, rel);
    const st = fs.statSync(full);
    if (!st.isFile()) return null;
    return { raw: fs.readFileSync(full, 'utf8'), mtimeMs: st.mtimeMs };
}

/** Config-only backup (allowlist). Returns {ok, file, fileName, bytes, sha256, files[], missing[]}. */
function createConfigBackup({ rootDir, destDir, nowMs } = {}) {
    try {
        const root = _rootDir(rootDir);
        const files = {};
        const missing = [];
        const candidates = [...ALLOWLIST_FILES];
        // Per-tenant allowlist files: walk data/tenants/*/.
        try {
            const tenantsDir = path.join(root, 'data', 'tenants');
            for (const id of fs.readdirSync(tenantsDir)) {
                for (const name of ['toggles.json', 'group_settings.json']) {
                    candidates.push('data/tenants/' + id + '/' + name);
                }
            }
        } catch {}
        for (const rel of candidates) {
            if (!isAllowlisted(rel)) continue; // never-list wins over allowlist
            try {
                const e = _readEntry(root, rel);
                if (!e) { missing.push(rel); continue; }
                files[rel] = e;
            } catch { missing.push(rel); }
        }
        const res = _writeEnvelope(root, destDir, 'config-only', 'config', files, nowMs);
        res.missing = missing;
        return res;
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
}

const MAX_FULL_RAW_BYTES = 3 * 1024 * 1024; // same cap as the old vault bundle

/** Full LOCAL-ONLY backup: every data/*.json EXCEPT the never-list.
 *  Local file only — no sends of any kind (this module has no network
 *  code). Session creds / HMAC secret / voice prefs / dynamic owners
 *  are all on the never-list and can never land in the bundle. */
function createFullLocalBackup({ rootDir, destDir, nowMs } = {}) {
    try {
        const root = _rootDir(rootDir);
        const files = {};
        const skipped = [];
        let totalRaw = 0;
        let truncated = false;
        const walk = (dir, prefix) => {
            let names = [];
            try { names = fs.readdirSync(dir); } catch { return; }
            for (const name of names.sort()) {
                const rel = prefix ? prefix + '/' + name : name;
                const full = path.join(root, rel);
                let st = null;
                try { st = fs.lstatSync(full); } catch { continue; }
                if (st.isDirectory()) {
                    if (isNeverListed(rel)) { skipped.push(rel + '/'); continue; }
                    walk(full, rel);
                    continue;
                }
                if (!st.isFile() || !name.endsWith('.json')) continue;
                if (isNeverListed(rel)) { skipped.push(rel); continue; }
                if (totalRaw >= MAX_FULL_RAW_BYTES) { truncated = true; skipped.push(rel); continue; }
                try {
                    const e = _readEntry(root, rel);
                    if (!e) continue;
                    totalRaw += Buffer.byteLength(e.raw, 'utf8');
                    files[rel] = e;
                } catch { skipped.push(rel); }
            }
        };
        walk(path.join(root, 'data'), 'data');
        const res = _writeEnvelope(root, destDir, 'full-local', 'full', files, nowMs);
        res.skipped = skipped;
        res.truncated = truncated;
        return res;
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
}

/** Restore a config/full envelope. Mtime-guard: only a NEWER backup copy
 *  overwrites the live file. Returns {ok, restored[], skippedStale[], rejected[]}. */
function restoreConfigBackup({ file, rootDir, nowMs } = {}) {
    try {
        const root = _rootDir(rootDir);
        if (!file) return { ok: false, error: 'no backup file given' };
        const gz = fs.readFileSync(String(file));
        const envelope = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
        if (!envelope || typeof envelope.files !== 'object') return { ok: false, error: 'invalid backup envelope' };
        const restored = [];
        const skippedStale = [];
        const rejected = [];
        for (const [rel, entry] of Object.entries(envelope.files)) {
            const r = normRel(rel);
            if (!isAllowlisted(r) && envelope.meta && envelope.meta.kind === 'config-only') { rejected.push(r); continue; }
            if (isNeverListed(r)) { rejected.push(r); continue; }
            if (!entry || typeof entry.raw !== 'string') { rejected.push(r); continue; }
            const full = path.join(root, r);
            let liveMtime = 0;
            try { liveMtime = fs.statSync(full).mtimeMs; } catch { liveMtime = 0; }
            if (Number(entry.mtimeMs || 0) <= liveMtime) { skippedStale.push(r); continue; }
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, entry.raw, 'utf8');
            try { fs.utimesSync(full, new Date(entry.mtimeMs), new Date(entry.mtimeMs)); } catch {}
            restored.push(r);
        }
        return { ok: true, restored, skippedStale, rejected };
    } catch (e) {
        return { ok: false, error: String(e && e.message ? e.message : e) };
    }
}

module.exports = {
    ALLOWLIST_FILES: [...ALLOWLIST_FILES],
    NEVER_LIST: ['.env*', 'session/**', 'sessions/**', '.mahiru-backup/**', 'data/buttonTokenSecret.json', 'data/tenants/**/auth/**', 'data/maya_error_reports.json', 'data/voice_prefs.json', 'data/dynamic_owners.json', 'vv_vault/**', 'data/vv_vault/**', 'data/backups/**', '*.tmp', '*.bak', '*.corrupt-*', 'baileys_store.json'],
    isAllowlisted,
    isNeverListed,
    createConfigBackup,
    createFullLocalBackup,
    restoreConfigBackup,
    setRootDirForTests
};
