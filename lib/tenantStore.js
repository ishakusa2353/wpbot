'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 — Tenant Store (Stage 3 Phase A, A3)
 *
 * `lib/mayaAtomicStore.js`-এর ওপরের ইন্টারফেস (plan §3.1 N-3, §5 K-7:
 * mayaAtomicStore = একমাত্র low-level লেখার পথ; tenantStore = তার ওপরের
 * ইন্টারফেস — দুই helper নয়, দ্বিতীয় tmp+rename কপি নয়)। তিনটি namespace:
 *
 *  - authStore   — auth/creds: শুধু পাথ + লেখা/পড়ার চুক্তি। আসল creds-লেখা
 *    Phase B-র `atomicAuth`-এর কাজ — এই ধাপে live auth ফাইল কখনো সরানো,
 *    কপি বা পুনর্লেখা হয় না; authStore শুধু নতুন ডেটার পাথ/চুক্তি ঠিক করে।
 *  - configStore — tenant/group সেটিংস (`config/settings.json`)।
 *  - meStore     — me/প্রোফাইল তথ্য (`me/profile.json`)।
 *
 * নিয়ম (সব বাধ্যতামূলক):
 *  - প্রতিটি অপারেশনে tenantId বাধ্যতামূলক — খালি/অনিরাপদ tenantId হলে
 *    throw (কখনো নীরবে root বা অন্য কারো ডিফল্ট নয়)।
 *  - কী/পাথে সবসময় tenantId থাকে; tenant-এর ডেটা শুধু
 *    `data/tenants/<tenantId>/`-এর ভেতরে থাকে।
 *  - Cross-tenant পড়া শুধু স্পষ্ট allowlist দিয়ে, শুধু root-এর জন্য,
 *    শুধু metadata (exists/size/mtime) — অন্য tenant-এর content কখনো নয়।
 *  - কোনো মাইগ্রেশন নয় — পুরোনো ডেটা যেখানে আছে সেখানেই থাকে;
 *    tenantStore শুধু নতুন ডেটার জন্য; বিদ্যমান কোনো ফাইল সরানো/কপি/
 *    পুনর্লেখা হয় না।
 *  - পাথ নিজে বানায় (path.join(process.cwd(), 'data', 'tenants', ...)) —
 *    tenantManager-এর ডেটা-পাথ ফাংশনের ওপর ভরসা করে না (PA-9: ওই
 *    ফাংশন segment sanitize করে না; tenantStore নিজে validate +
 *    containment-চেক করে, লেখায় mayaAtomicStore.writeTenantJson দিয়ে)।
 *  - Dependency: শুধু fs/path + ./mayaAtomicStore — অন্য কোনো Maya মডিউল
 *    require নয় (load-order cycle এড়াতে; tenantManager দরকার নেই)।
 *  - নতুন ফাইল envelope-সহ লেখা হয় ({version, updatedAt, tenantId,
 *    payload} — mayaAtomicStore-এর opt-in)।
 */

const fs = require('fs');
const path = require('path');
const mayaAtomicStore = require('./mayaAtomicStore');

// tenantManager.ROOT_TENANT_ID-এর মান — tenantStore tenantManager require
// করে না (cycle এড়াতে), তাই মানটি এখানে ধ্রুবক হিসেবে রাখা হলো।
const ROOT_TENANT_ID = 'root';

// mayaAtomicStore.writeTenantJson-এর tenantId-নিয়মের সাথে হুবহু মিলিয়ে:
// খালি, '.', '..', 'unknown', স্ল্যাশ-সহ বা অক্ষর-বহির্ভূত মান নিষিদ্ধ।
const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Namespace-ভেতরের কী-ও একই নিরাপদ আকৃতি (স্ল্যাশ/traversal কখনো নয়)।
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const AUTH_REL = path.join('auth', 'creds.json');
const CONFIG_REL = path.join('config', 'settings.json');
const ME_REL = path.join('me', 'profile.json');

function assertTenantId(tenantId) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
        throw new Error('[tenantStore] tenantId বাধ্যতামূলক (খালি হতে পারবে না)');
    }
    if (tenantId === '.' || tenantId === '..' || tenantId === 'unknown') {
        throw new Error(`[tenantStore] unsafe tenantId: ${tenantId}`);
    }
    if (!TENANT_ID_RE.test(tenantId)) {
        throw new Error(`[tenantStore] unsafe tenantId: ${tenantId}`);
    }
    return tenantId;
}

function assertKey(key) {
    if (typeof key !== 'string' || key.length === 0) {
        throw new Error('[tenantStore] key বাধ্যতামূলক (খালি হতে পারবে না)');
    }
    if (!KEY_RE.test(key)) {
        throw new Error(`[tenantStore] unsafe key: ${key}`);
    }
    return key;
}

/** এই tenant-এর রুট: data/tenants/<tenantId>/ (absolute)। */
function getTenantRoot(tenantId) {
    assertTenantId(tenantId);
    return path.resolve(process.cwd(), 'data', 'tenants', tenantId);
}

/**
 * tenant-স্কোপড পাথ — relPath-এ absolute পাথ বা `..` সেগমেন্ট থাকলে throw;
 * resolved পাথ tenant-রুটের বাইরে গেলে throw (containment, PA-9)।
 */
function resolveTenantPath(tenantId, relPath) {
    assertTenantId(tenantId);
    if (typeof relPath !== 'string' || relPath.length === 0) {
        throw new Error('[tenantStore] relPath খালি হতে পারবে না');
    }
    if (path.isAbsolute(relPath)) {
        throw new Error(`[tenantStore] absolute relPath নিষিদ্ধ: ${relPath}`);
    }
    const segments = relPath.split(/[\\/]/);
    if (segments.includes('..')) {
        throw new Error(`[tenantStore] traversal relPath নিষিদ্ধ: ${relPath}`);
    }
    const root = getTenantRoot(tenantId);
    const resolved = path.resolve(root, relPath);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error(`[tenantStore] containment ব্যর্থ: ${relPath}`);
    }
    return resolved;
}

function _readNs(tenantId, relPath) {
    return mayaAtomicStore.readJson(resolveTenantPath(tenantId, relPath), null);
}

function _writeNs(tenantId, relPath, data) {
    // একমাত্র লেখার পথ — mayaAtomicStore.writeTenantJson (tmp -> fsync ->
    // rename + .bak + containment); envelope:true = নতুন ফাইলের আকৃতি।
    return mayaAtomicStore.writeTenantJson(tenantId, relPath, data, { envelope: true });
}

function _readEnvelopePayload(tenantId, relPath) {
    const raw = _readNs(tenantId, relPath);
    if (raw == null) return null;
    // envelope-আকৃতি হলে payload ফেরে; পুরোনো সরাসরি JSON হলে সেটাই ফেরে
    // (পড়া কখনো ফরম্যাটের কারণে ভাঙবে না — লেখা শুধু envelope-এ)।
    if (typeof raw === 'object' && raw !== null && 'payload' in raw && 'version' in raw) {
        return raw.payload;
    }
    return raw;
}

function _getKey(tenantId, relPath, key, fallback = undefined) {
    assertKey(key);
    const obj = _readEnvelopePayload(tenantId, relPath);
    if (obj == null || typeof obj !== 'object') return fallback;
    return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : fallback;
}

function _setKey(tenantId, relPath, key, value) {
    assertKey(key);
    const obj = _readEnvelopePayload(tenantId, relPath);
    const next = (obj != null && typeof obj === 'object' && !Array.isArray(obj)) ? { ...obj } : {};
    next[key] = value;
    return _writeNs(tenantId, relPath, next);
}

function _metaOf(filePath) {
    try {
        const st = fs.statSync(filePath);
        if (!st.isFile()) return null;
        return { exists: true, sizeBytes: st.size, mtimeMs: st.mtimeMs };
    } catch {
        return { exists: false, sizeBytes: 0, mtimeMs: 0 };
    }
}

// ---------------------------------------------------------------- auth
// পাথ + লেখা/পড়ার চুক্তি মাত্র। আসল creds-লেখা Phase B-র atomicAuth-এর;
// এই ধাপে live auth ফাইল কখনো সরানো/কপি/পুনর্লেখা হয় না।
const authStore = {
    getPath: (tenantId) => resolveTenantPath(tenantId, AUTH_REL),
    readAuth: (tenantId) => _readEnvelopePayload(tenantId, AUTH_REL),
    writeAuth: (tenantId, creds) => {
        if (creds == null || typeof creds !== 'object' || Array.isArray(creds)) {
            throw new Error('[tenantStore] authStore.writeAuth: creds অবজেক্ট হতে হবে');
        }
        return _writeNs(tenantId, AUTH_REL, creds);
    }
};

// --------------------------------------------------------------- config
const configStore = {
    getPath: (tenantId) => resolveTenantPath(tenantId, CONFIG_REL),
    readConfig: (tenantId) => _readEnvelopePayload(tenantId, CONFIG_REL),
    writeConfig: (tenantId, obj) => {
        if (obj == null || typeof obj !== 'object' || Array.isArray(obj)) {
            throw new Error('[tenantStore] configStore.writeConfig: অবজেক্ট হতে হবে');
        }
        return _writeNs(tenantId, CONFIG_REL, obj);
    },
    getConfig: (tenantId, key, fallback) => _getKey(tenantId, CONFIG_REL, key, fallback),
    setConfig: (tenantId, key, value) => _setKey(tenantId, CONFIG_REL, key, value)
};

// ------------------------------------------------------------------- me
const meStore = {
    getPath: (tenantId) => resolveTenantPath(tenantId, ME_REL),
    readMe: (tenantId) => _readEnvelopePayload(tenantId, ME_REL),
    writeMe: (tenantId, obj) => {
        if (obj == null || typeof obj !== 'object' || Array.isArray(obj)) {
            throw new Error('[tenantStore] meStore.writeMe: অবজেক্ট হতে হবে');
        }
        return _writeNs(tenantId, ME_REL, obj);
    },
    getMe: (tenantId, key, fallback) => _getKey(tenantId, ME_REL, key, fallback),
    setMe: (tenantId, key, value) => _setKey(tenantId, ME_REL, key, value)
};

// ------------------------------------------------------- cross-tenant
/**
 * Cross-tenant metadata পড়া — শুধু root diagnostics-এর জন্য, শুধু স্পষ্ট
 * allowlist দিয়ে। ফেরত শুধু metadata (প্রতি namespace-এ exists/size/
 * mtime) — অন্য tenant-এর content কখনো ফেরে না। allowlist ছাড়া, অ-root
 * requester হলে, বা target allowlist-এ না থাকলে throw।
 */
function readCrossTenantMeta(requesterTenantId, targetTenantId, opts = {}) {
    assertTenantId(requesterTenantId);
    assertTenantId(targetTenantId);
    if (requesterTenantId !== ROOT_TENANT_ID) {
        throw new Error('[tenantStore] cross-tenant metadata শুধু root পড়তে পারে');
    }
    const allowlist = opts.allowlist;
    if (!Array.isArray(allowlist) || !allowlist.includes(targetTenantId)) {
        throw new Error(`[tenantStore] cross-tenant read allowlist-এ নেই: ${targetTenantId}`);
    }
    return {
        tenantId: targetTenantId,
        namespaces: {
            auth: _metaOf(resolveTenantPath(targetTenantId, AUTH_REL)),
            config: _metaOf(resolveTenantPath(targetTenantId, CONFIG_REL)),
            me: _metaOf(resolveTenantPath(targetTenantId, ME_REL))
        }
    };
}

/** Root diagnostics-এর জন্য tenant-তালিকা (শুধু ডিরেক্টরি নাম — metadata)। */
function listTenants(requesterTenantId) {
    assertTenantId(requesterTenantId);
    if (requesterTenantId !== ROOT_TENANT_ID) {
        throw new Error('[tenantStore] tenant-তালিকা শুধু root পড়তে পারে');
    }
    const root = path.resolve(process.cwd(), 'data', 'tenants');
    try {
        return fs.readdirSync(root, { withFileTypes: true })
            .filter((e) => e.isDirectory() && TENANT_ID_RE.test(e.name))
            .map((e) => e.name)
            .sort();
    } catch {
        return [];
    }
}

/**
 * টেস্ট-হেল্পার: tenantStore-এ কোনো in-memory ক্যাশ নেই (সব state ডিস্কে),
 * তাই clear করার কিছু নেই — API-স্থিতির জন্য no-op রাখা হলো।
 */
function resetForTests() {
    return true;
}

module.exports = {
    authStore,
    configStore,
    meStore,
    getTenantRoot,
    resolveTenantPath,
    readCrossTenantMeta,
    listTenants,
    resetForTests,
    ROOT_TENANT_ID
};
