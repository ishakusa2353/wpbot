'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 — Plugin Manifest + Discovery (Stage 3 Phase A, A4)
 *
 * Manifest + discovery (plan §3.1 N-5, §3.4, §5 PA-3, §8 Q4)।
 *
 * কোড বনাম ডেটা বিভাজন (PA-3):
 *  - কোড:   <cwd>/plugins/*.js          (বিদ্যমান PLUGINS_DIR; repo-তে আজ নেই)
 *  - ডেটা:   <cwd>/data/plugins/<name>/ (manifest + state; gitignored)
 *  - manifest: data/plugins/<name>/plugin.json
 *    { name, version, skills:[], tools:[], enabled, dataDir, sha256? }
 *
 * চুক্তি:
 *  - scanPlugins() — code ডিরেক্টরি না থাকলে no-op ({ valid:[], skipped:[] }),
 *    কখনো crash নয়; manifest-ছাড়া প্লাগইন skip + লগ — কখনো মুছবে না,
 *    ভাঙবে না (Q4 অনুমোদিত সিদ্ধান্ত; manifest যোগ করা Phase C-র কাজ)।
 *  - validateManifest(name, { codePath, dataDir }) — schema যাচাই;
 *    ভাঙা manifest = { ok:false, error } — কখনো throw নয়, কখনো crash নয়।
 *    manifest-এ sha256 থাকলে code ফাইলের SHA-256-এর সাথে মিলতে হবে।
 *  - enabled:false হলে প্লাগইন লোডই নয় (valid-এ আসে না)।
 *  - fingerprintFile(filePath) — SHA-256 hex; পড়া না গেলে null।
 *  - getPluginDataDir(name) — containment-সহ; নামে traversal থাকলে throw।
 *
 * Dependency: শুধু fs/path/crypto + ./mayaAtomicStore (manifest পড়ায়
 * .bak fallback পেতে; না থাকলে fs fallback) — অন্য কোনো Maya মডিউল
 * require নয় (load-order cycle এড়াতে)।
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let mayaAtomicStore = null;
try {
    mayaAtomicStore = require('./mayaAtomicStore');
} catch {
    mayaAtomicStore = null;
}

// প্লাগইন নাম: ছোট হাতের ইংরেজি, সংখ্যা, - ও _ ; 1-28 অক্ষর (D-6)।
const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,27}$/;
// সংস্করণ: semver-আকৃতি (1.2.3, 1.2.3-beta.1)।
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/i;

function getCodeDir() {
    return path.join(process.cwd(), 'plugins');
}

function getDataRoot() {
    return path.join(process.cwd(), 'data', 'plugins');
}

function _manifestPath(name, dataDir) {
    const root = dataDir ? path.resolve(String(dataDir)) : getDataRoot();
    return path.join(root, name, 'plugin.json');
}

function _isStringArray(value) {
    return Array.isArray(value) && value.every((v) => typeof v === 'string' && v.length > 0);
}

/**
 * ফাইলের SHA-256 ফিঙ্গারপ্রিন্ট (hex)। পড়া না গেলে null — throw নয়।
 */
function fingerprintFile(filePath) {
    try {
        const buf = fs.readFileSync(filePath);
        return crypto.createHash('sha256').update(buf).digest('hex');
    } catch {
        return null;
    }
}

/**
 * Manifest যাচাই — কখনো throw নয়।
 * @returns { ok:true, manifest } বা { ok:false, error }
 * manifest অনুপস্থিত / ভাঙা JSON / schema-ভঙ্গ / নাম-অমিল / fingerprint
 * অমিল — সবই { ok:false } (skip + লগ; crash নয়)।
 */
function validateManifest(name, { codePath = null, dataDir = null } = {}) {
    try {
        const cleanName = String(name || '').toLowerCase();
        if (!PLUGIN_NAME_RE.test(cleanName)) {
            return { ok: false, error: `invalid plugin name: ${String(name || '')}` };
        }
        const manifestFile = _manifestPath(cleanName, dataDir);
        if (!fs.existsSync(manifestFile)) {
            return { ok: false, error: 'manifest missing' };
        }
        let raw = null;
        if (mayaAtomicStore && typeof mayaAtomicStore.readJson === 'function') {
            raw = mayaAtomicStore.readJson(manifestFile, null);
        } else {
            try {
                raw = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
            } catch {
                raw = null;
            }
        }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return { ok: false, error: 'manifest unreadable or invalid JSON' };
        }
        if (typeof raw.name !== 'string' || raw.name.toLowerCase() !== cleanName) {
            return { ok: false, error: 'manifest name mismatch' };
        }
        if (typeof raw.version !== 'string' || !VERSION_RE.test(raw.version)) {
            return { ok: false, error: 'manifest version invalid' };
        }
        if (raw.skills !== undefined && !_isStringArray(raw.skills)) {
            return { ok: false, error: 'manifest skills must be an array of strings' };
        }
        if (raw.tools !== undefined && !_isStringArray(raw.tools)) {
            return { ok: false, error: 'manifest tools must be an array of strings' };
        }
        if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
            return { ok: false, error: 'manifest enabled must be boolean' };
        }
        if (raw.dataDir !== undefined) {
            if (typeof raw.dataDir !== 'string' || path.isAbsolute(raw.dataDir) || raw.dataDir.split(path.sep).includes('..')) {
                return { ok: false, error: 'manifest dataDir must be a relative path without ..' };
            }
        }
        let sha256 = null;
        if (raw.sha256 !== undefined) {
            if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) {
                return { ok: false, error: 'manifest sha256 invalid' };
            }
            sha256 = raw.sha256.toLowerCase();
            if (!codePath) {
                return { ok: false, error: 'fingerprint cannot be verified without codePath' };
            }
            const actual = fingerprintFile(codePath);
            if (actual === null || actual.toLowerCase() !== sha256) {
                return { ok: false, error: 'fingerprint mismatch' };
            }
        }
        return {
            ok: true,
            manifest: {
                name: cleanName,
                version: raw.version,
                skills: Array.isArray(raw.skills) ? [...raw.skills] : [],
                tools: Array.isArray(raw.tools) ? [...raw.tools] : [],
                enabled: raw.enabled !== undefined ? raw.enabled : true,
                dataDir: typeof raw.dataDir === 'string' ? raw.dataDir : '',
                sha256
            }
        };
    } catch (err) {
        return { ok: false, error: `manifest validation failed: ${err?.message || 'error'}` };
    }
}

/**
 * প্লাগইন discovery — কখনো throw নয়।
 * @returns { valid: [{ name, manifest, codePath, fingerprint }], skipped: [{ name, reason }] }
 *  - code ডিরেক্টরি না থাকলে no-op (valid + skipped দুটোই খালি)।
 *  - manifest-ছাড়া / ভাঙা / fingerprint-অমিল / disabled — সব skip।
 *    skip করা ফাইল ডিস্কে যেমন ছিল তেমনই থাকে (Q4: কখনো মুছবে না)।
 */
function scanPlugins({ codeDir = null, dataDir = null } = {}) {
    const out = { valid: [], skipped: [] };
    const dir = codeDir ? path.resolve(String(codeDir)) : getCodeDir();
    try {
        if (!fs.existsSync(dir)) return out;
        let files;
        try {
            files = fs.readdirSync(dir);
        } catch {
            return out;
        }
        for (const f of files) {
            if (!f.endsWith('.js') || f.startsWith('_')) continue;
            const name = f.slice(0, -3).toLowerCase().replace(/[^a-z0-9_-]/g, '');
            if (!name) continue;
            const codePath = path.join(dir, f);
            try {
                const check = validateManifest(name, { codePath, dataDir });
                if (!check.ok) {
                    out.skipped.push({ name, reason: check.error });
                    continue;
                }
                if (check.manifest.enabled === false) {
                    out.skipped.push({ name, reason: 'disabled in manifest' });
                    continue;
                }
                out.valid.push({
                    name,
                    manifest: check.manifest,
                    codePath,
                    fingerprint: fingerprintFile(codePath)
                });
            } catch (err) {
                out.skipped.push({ name, reason: `scan error: ${err?.message || 'error'}` });
            }
        }
    } catch {
        // discovery কখনো caller-কে মারবে না — খালি ফলাফলই নিরাপদ।
    }
    return out;
}

/**
 * প্লাগইনের ডেটা ডিরেক্টরি — containment-সহ।
 * নাম অবৈধ হলে বা resolved পাথ data root-এর বাইরে গেলে throw।
 * ডিরেক্টরি বানায় না — শুধু পাথ ফেরত দেয়।
 */
function getPluginDataDir(name, { dataDir = null } = {}) {
    const cleanName = String(name || '').toLowerCase();
    if (!PLUGIN_NAME_RE.test(cleanName)) {
        throw new Error(`invalid plugin name: ${String(name || '')}`);
    }
    const root = path.resolve(dataDir ? String(dataDir) : getDataRoot());
    const resolved = path.resolve(root, cleanName);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error('plugin data dir escapes data root');
    }
    if (resolved === root) {
        throw new Error('plugin data dir escapes data root');
    }
    return resolved;
}

module.exports = {
    scanPlugins,
    validateManifest,
    fingerprintFile,
    getPluginDataDir,
    getCodeDir,
    getDataRoot,
    PLUGIN_NAME_RE
};
