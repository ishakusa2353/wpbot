'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 — Atomic JSON Store (Stage 3 Phase A, A2)
 *
 * একমাত্র low-level JSON লেখার পথ (plan §3.1 N-2, §3.4 mayaAtomicStore
 * contract, §5 PA-2)। tenantManager / main.js / tenantStateStore-এর তিনটি
 * tmp+rename কপি (fsync নেই, লক নেই, .bak নেই) এই মডিউলে delegate করে —
 * নতুন কোথাও আর tmp+rename কপি বানানো নিষিদ্ধ।
 *
 * চুক্তি:
 *  - atomicWriteJson(filePath, data, { envelope, compact, tenantId })
 *      tmp `${filePath}.${pid}.${Date.now()}.tmp` -> write -> fsyncSync(fd)
 *      -> renameSync; পুরোনো ফাইল থাকলে আগে `.bak`-এ এক কপি (overwrite);
 *      tmp পরিষ্কার finally-তে। envelope:true হলে data-কে
 *      { version, updatedAt, tenantId, payload }-এ মোড়ানো হয়;
 *      envelope:false (ডিফল্ট) হলে data হুবহু লেখা হয় — legacy ফাইলের
 *      byte-আকৃতি অপরিবর্তিত থাকে। compact:true হলে এক লাইনে JSON।
 *  - readJson(filePath, fallback) — parse-fail হলে `${filePath}.bak`
 *      থেকে ফেরত; সেটাও fail হলে fallback (purge/quarantine নয়)।
 *  - withFileLock(filePath, fn, { timeoutMs }) — per-file promise-চেইন;
 *      একই ফাইলে concurrent লেখা serialize হয়; lock-এর জন্য অপেক্ষা
 *      timeoutMs (ডিফল্ট 10s) ছাড়ালে error — নীরবে এগিয়ে যাওয়া নয়।
 *  - writeTenantJson(tenantId, relPath, data, opts) — tenantId বাধ্যতামূলক
 *      (খালি/unsafe হলে throw); relPath-এ `..` থাকলে throw; resolved পাথ
 *      `data/tenants/<tenantId>/`-এর ভেতরে না থাকলে throw (containment)।
 *  - sanitizeSegment(seg) — পাথ-সেগমেন্ট নিরাপদ করা (`/`, `\`, `..` বাদ)।
 *
 * Dependency: শুধু `fs`/`path` — কোনো Maya মডিউল require নয়
 * (load-order cycle এড়াতে)।
 */

const fs = require('fs');
const path = require('path');

// Lock-এর জন্য সর্বোচ্চ অপেক্ষা — 10s (plan §3.4)। timeout হলে error,
// নীরবে এগিয়ে যাওয়া নয়।
const LOCK_TIMEOUT_MS = 10000;

// Envelope সংস্করণ — নতুন ফাইলে শুধু এই আকৃতি ব্যবহৃত হয়।
const ENVELOPE_VERSION = 1;

// per-file promise-চেইন: resolved-পাথ -> settled-হওয়া-বাকি promise।
const _locks = new Map();

function _bakPath(filePath) {
    return `${filePath}.bak`;
}

function _serialize(data, opts) {
    const payload = opts.envelope
        ? {
            version: ENVELOPE_VERSION,
            updatedAt: Date.now(),
            tenantId: opts.tenantId != null ? String(opts.tenantId) : null,
            payload: data
        }
        : data;
    return opts.compact ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
}

/**
 * Atomic JSON write — tmp -> fsync -> rename (+ পুরোনো কপির .bak)।
 * সফল হলে true, যেকোনো ব্যর্থতায় false (throw নয় — caller-রা
 * true/false-এ সিদ্ধান্ত নেয়; main.js-এর delegate throw-তে রূপান্তর করে)।
 */
function atomicWriteJson(filePath, data, opts = {}) {
    const target = String(filePath);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    let fd = null;
    try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // পুরোনো ফাইল থাকলে আগে .bak-এ এক কপি (overwrite) — লেখা ব্যর্থ
        // হলেও আগের ভালো কপি readJson-এর ফলব্যাক হিসেবে থাকে।
        if (fs.existsSync(target)) {
            try { fs.copyFileSync(target, _bakPath(target)); } catch {}
        }
        const text = _serialize(data, opts);
        fd = fs.openSync(tmp, 'w');
        fs.writeFileSync(fd, text, 'utf8');
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = null;
        fs.renameSync(tmp, target);
        return true;
    } catch {
        return false;
    } finally {
        if (fd !== null) { try { fs.closeSync(fd); } catch {} }
        try { fs.unlinkSync(tmp); } catch {}
    }
}

/**
 * JSON read — corrupt হলে .bak থেকে ফেরত, সেটাও fail হলে fallback।
 * কখনো purge/quarantine করে না (PA-10)।
 */
function readJson(filePath, fallback = null) {
    const target = String(filePath);
    try {
        if (!fs.existsSync(target)) return fallback;
        return JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch {}
    try {
        const bak = _bakPath(target);
        if (!fs.existsSync(bak)) return fallback;
        return JSON.parse(fs.readFileSync(bak, 'utf8'));
    } catch {
        return fallback;
    }
}

/**
 * Per-file লক — একই ফাইলে concurrent কল serialize হয়। timeoutMs-এর
 * মধ্যে লক না পেলে (আগের holder শেষ না হলে) error throw করে; timed-out
 * caller-এর fn চালানো হয় না। fn sync/async দুটোই চলতে পারে।
 */
function withFileLock(filePath, fn, opts = {}) {
    const key = path.resolve(String(filePath));
    const timeoutMs = Number(opts.timeoutMs ?? LOCK_TIMEOUT_MS);
    const prev = _locks.get(key) || Promise.resolve();

    let timedOut = false;
    const timeoutError = () => new Error(
        `[mayaAtomicStore] file lock timeout (${timeoutMs}ms): ${key}`
    );
    // চেইন-এন্ট্রি: আগের holder শেষ হলে fn চলে (timed-out হলে fn skip)।
    const task = prev.catch(() => {}).then(() => {
        if (timedOut) throw timeoutError();
        return fn();
    });
    const settled = task.catch(() => {});
    _locks.set(key, settled);
    const cleanup = () => { if (_locks.get(key) === settled) _locks.delete(key); };
    task.then(cleanup, cleanup);

    let timer = null;
    const timeoutP = new Promise((_, reject) => {
        timer = setTimeout(() => { timedOut = true; reject(timeoutError()); }, timeoutMs);
        if (timer.unref) timer.unref();
    });
    return Promise.race([task, timeoutP]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

/**
 * পাথ-সেগমেন্ট নিরাপদ করা — `/`, `\` ও `..` সরিয়ে `_` বসানো হয়;
 * খালি/`.`/`..` হলে `_` ফেরে (কখনো traversal সেগমেন্ট ফেরে না)।
 */
function sanitizeSegment(seg) {
    // ক্রম গুরুত্বপূর্ণ: আগে `..` সরানো হয় (নইলে '../' -> '.._' -> '__'
    // হয়ে যেত), তারপর `/`/`\`, তারপর বাকি অনিরাপদ অক্ষর।
    let s = String(seg ?? '').replace(/\.\./g, '_').replace(/[/\\]/g, '_');
    s = s.replace(/[^A-Za-z0-9._-]/g, '_');
    // শুধু `.`/`_`/`-` দিয়ে গঠিত সেগমেন্ট (যেমন '../', '..', '.') অর্থহীন
    // — একটাই নিরাপদ '_' ফেরে।
    if (!s || /^[_.-]+$/.test(s)) return '_';
    return s;
}

function _isSafeTenantId(tenantId) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) return false;
    if (tenantId === '.' || tenantId === '..' || tenantId === 'unknown') return false;
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tenantId);
}

/**
 * Tenant-স্কোপড লেখা — tenantId বাধ্যতামূলক; relPath-এ `..` বা absolute
 * পাথ থাকলে throw; resolved পাথ data/tenants/<tenantId>/ -এর ভেতরে না
 * থাকলে throw (containment, PA-9)। সফল হলে true, লেখা-ব্যর্থতায় false।
 */
function writeTenantJson(tenantId, relPath, data, opts = {}) {
    if (!_isSafeTenantId(tenantId)) {
        throw new Error(`[mayaAtomicStore] unsafe tenantId: ${String(tenantId)}`);
    }
    if (typeof relPath !== 'string' || relPath.length === 0) {
        throw new Error('[mayaAtomicStore] relPath খালি হতে পারবে না');
    }
    if (path.isAbsolute(relPath)) {
        throw new Error(`[mayaAtomicStore] absolute relPath নিষিদ্ধ: ${relPath}`);
    }
    const segments = relPath.split(/[\\/]/);
    if (segments.includes('..')) {
        throw new Error(`[mayaAtomicStore] traversal relPath নিষিদ্ধ: ${relPath}`);
    }
    const root = path.resolve(process.cwd(), 'data', 'tenants', tenantId);
    const resolved = path.resolve(root, relPath);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error(`[mayaAtomicStore] containment ব্যর্থ: ${relPath}`);
    }
    return atomicWriteJson(resolved, data, { ...opts, tenantId });
}

module.exports = {
    atomicWriteJson,
    readJson,
    withFileLock,
    writeTenantJson,
    sanitizeSegment,
    LOCK_TIMEOUT_MS,
    ENVELOPE_VERSION
};
