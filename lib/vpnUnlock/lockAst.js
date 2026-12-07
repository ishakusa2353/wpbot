'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/lockAst.js — লক-ইনভেন্টরি / লক-স্ট্রিপ / ক্যাননিকাল পেলোড।
 *
 * গুরুত্বপূর্ণ সংজ্ঞা (গেট ৪/৬-এর ভিত্তি): "পেলোড" = টানেল কনফিগের
 * বিষয়বস্তু (InjectConfig/SshConfig/V2RayConfig-এর ভেতরের ফিল্ড)।
 * লক-ফ্ল্যাগ (IsEncrypted/IsLocked/IsSshLocked) পেলোড নয়, মেটাডেটা —
 * canonicalPayload() সেগুলো বাদ দিয়ে হ্যাশ করে। না হলে লক খোলা
 * মাত্রই (true → false) পেলোড-হ্যাশ বদলে গেট ৪ সবসময় ফেল করত।
 * detail-এ শুধু উপস্থিতি + দৈর্ঘ্য — ভ্যালু কখনো নয়।
 *
 * L1 ফিল্ড (Password/Message/ExpiredAtTimestamp/HardwareIdList/
 * IsSshLocked) রুটে বা LockedAppConfig নেস্টেড ম্যাপে — দুই জায়গাতেই
 * দেখা হয় (বাস্তব পেলোডে এগুলো LockedAppConfig-এর ভেতরে থাকে —
 * codecs/darkTunnel.js-এর _l1Field-এর মতো)। inventory আর strip
 * একই ফিল্ড-সেট দেখে — যা ইনভেন্টরিতে আসে, strip তা সরায়।
 */
const crypto = require('crypto');

const L1_LOCK_FIELDS = Object.freeze([
    { field: 'Password', kind: 'password-field' },
    { field: 'Message', kind: 'message' },
    { field: 'ExpiredAtTimestamp', kind: 'expiry' },
    { field: 'HardwareIdList', kind: 'hwid' }
]);
const L2_CONFIGS = Object.freeze(['InjectConfig', 'SshConfig', 'V2RayConfig']);
const LOCK_FLAG_FIELDS = Object.freeze(['IsEncrypted', 'IsLocked', 'IsSshLocked']);

// ── জেনেরিক রেস্ট্রিকশন ফ্ল্যাগ (UNLOCK ENGINE v3.0 §2 — ইন্টিগ্রেশন) ──────
// Dark Tunnel-এর আসল স্কিমায় এই কীগুলো নেই (dark.go-তে শুধু উপরের
// ফিল্ডগুলোই আছে), কিন্তু অচেনা র‍্যাপার/ভবিষ্যৎ ফরম্যাটে একই অর্থের
// ফ্ল্যাগ থাকলে সেগুলোও লক — তাই ইনভেন্টরি + স্ট্রিপ + ক্যাননিকাল
// পেলোড — তিন জায়গাতেই একই সেট দেখা হয় (নইলে গেট ৪ ভুয়া-ফেল করত)।
// মিল case-insensitive, পুরো কী-নামে। Encrypted* Buffer-এর ভেতরে
// ঢোকা হয় না (opaque সাইফারটেক্সট)।
const GENERIC_LOCK_KEYS = Object.freeze([
    'locked', 'islocked', 'lockconfig', 'blockroot', 'blockplaystore',
    'blockmobiledata', 'blocktorrent', 'hwid', 'hardwareid', 'expiry'
]);
const GENERIC_LOCK_LABELS = Object.freeze({
    locked: 'Config Lock', islocked: 'Config Lock', lockconfig: 'Config Lock',
    blockroot: 'Root Block', blockplaystore: 'Play Store Block',
    blockmobiledata: 'Mobile Data Block', blocktorrent: 'Torrent Block',
    hwid: 'HWID', hardwareid: 'HWID', expiry: 'মেয়াদ'
});

// LOCK_FLAG_FIELDS-এর কী (IsEncrypted/IsLocked/IsSshLocked) জেনেরিক
// সেটের বাইরে — ওগুলো false করা হয়, মোছা হয় না (মুছলে গেট ৫-এর
// টাইপ-ট্রি ভাঙে: stripped ম্যাপে কী থাকে না, re-decoded ম্যাপে থাকে)।
const LOCK_FLAG_LOWER = new Set(LOCK_FLAG_FIELDS.map((f) => f.toLowerCase()));
function isGenericLockKey(k) {
    const lower = String(k).toLowerCase();
    return GENERIC_LOCK_KEYS.includes(lower) && !LOCK_FLAG_LOWER.has(lower);
}

/** Map/plain-object-কে রিকার্সিভ হেঁটে জেনেরিক লক-কী খুঁজে বের করো। */
function scanGenericLocks(value, path, out) {
    if (value instanceof Map) {
        for (const [k, v] of value) {
            const key = String(k);
            const lower = key.toLowerCase();
            if (isGenericLockKey(lower)) {
                out.push({ kind: 'restriction', field: path ? `${path}.${key}` : key, detail: { present: true } });
            } else if (v instanceof Map || (v && typeof v === 'object' && !Buffer.isBuffer(v) && !(v instanceof Uint8Array) && !Array.isArray(v))) {
                scanGenericLocks(v, path ? `${path}.${key}` : key, out);
            } else if (Array.isArray(v)) {
                v.forEach((el, i) => scanGenericLocks(el, `${path ? `${path}.${key}` : key}[${i}]`, out));
            }
        }
        return;
    }
    if (value && typeof value === 'object' && !Buffer.isBuffer(value) && !(value instanceof Uint8Array) && !Array.isArray(value)) {
        for (const [k, v] of Object.entries(value)) {
            const lower = String(k).toLowerCase();
            if (isGenericLockKey(lower)) {
                out.push({ kind: 'restriction', field: path ? `${path}.${k}` : k, detail: { present: true } });
            } else if (v instanceof Map || (v && typeof v === 'object' && !Buffer.isBuffer(v) && !(v instanceof Uint8Array) && !Array.isArray(v))) {
                scanGenericLocks(v, path ? `${path}.${k}` : k, out);
            } else if (Array.isArray(v)) {
                v.forEach((el, i) => scanGenericLocks(el, `${path ? `${path}.${k}` : k}[${i}]`, out));
            }
        }
        return;
    }
    if (Array.isArray(value)) value.forEach((el, i) => scanGenericLocks(el, `${path}[${i}]`, out));
}

/** জেনেরিক লক-কী মুছে ফেলো (রিকার্সিভ); সরানো এন্ট্রি removed-এ জমা হয়। */
function stripGenericLocks(value, path, removed) {
    if (value instanceof Map) {
        for (const k of [...value.keys()]) {
            const key = String(k);
            if (isGenericLockKey(key)) {
                value.delete(k);
                removed.push({ kind: 'restriction', field: path ? `${path}.${key}` : key, detail: { action: 'removed' } });
            } else {
                stripGenericLocks(value.get(k), path ? `${path}.${key}` : key, removed);
            }
        }
        return;
    }
    if (value && typeof value === 'object' && !Buffer.isBuffer(value) && !(value instanceof Uint8Array) && !Array.isArray(value)) {
        for (const k of Object.keys(value)) {
            if (isGenericLockKey(k)) {
                delete value[k];
                removed.push({ kind: 'restriction', field: path ? `${path}.${k}` : k, detail: { action: 'removed' } });
            } else {
                stripGenericLocks(value[k], path ? `${path}.${k}` : k, removed);
            }
        }
        return;
    }
    if (Array.isArray(value)) value.forEach((el, i) => stripGenericLocks(el, `${path}[${i}]`, removed));
}

// ── Map / plain-object নিরপেক্ষ অ্যাক্সেস (exact, তারপর case-insensitive) ──
function entriesOf(mapOrObj) {
    if (mapOrObj instanceof Map) return [...mapOrObj.entries()];
    if (mapOrObj && typeof mapOrObj === 'object' && !Array.isArray(mapOrObj) && !Buffer.isBuffer(mapOrObj)) {
        return Object.entries(mapOrObj);
    }
    return [];
}

function findKey(mapOrObj, name) {
    const entries = entriesOf(mapOrObj);
    for (const [k] of entries) if (String(k) === name) return k;
    const lower = name.toLowerCase();
    for (const [k] of entries) if (String(k).toLowerCase() === lower) return k;
    return undefined;
}

function getField(mapOrObj, name) {
    const k = findKey(mapOrObj, name);
    if (k === undefined) return undefined;
    return mapOrObj instanceof Map ? mapOrObj.get(k) : mapOrObj[k];
}

function setField(mapOrObj, key, value) {
    if (mapOrObj instanceof Map) mapOrObj.set(key, value);
    else mapOrObj[key] = value;
}

function deleteField(mapOrObj, key) {
    if (mapOrObj instanceof Map) mapOrObj.delete(key);
    else delete mapOrObj[key];
}

/** ভ্যালুর দৈর্ঘ্য মাত্র (Buffer/string/array-এর দৈর্ঘ্য, নইলে 1)। */
function valueLength(v) {
    if (Buffer.isBuffer(v)) return v.length;
    if (typeof v === 'string') return v.length;
    if (Array.isArray(v)) return v.length;
    if (v instanceof Map || v instanceof Set) return v.size;
    return 1;
}

/** নিজের deepClone: Map / Array / Buffer / plain-object / Date / ext। */
function deepClone(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Buffer.isBuffer(v)) return Buffer.from(v);
    if (v instanceof Uint8Array) return new Uint8Array(v);
    if (v instanceof Date) return new Date(v.getTime());
    if (Array.isArray(v)) return v.map(deepClone);
    if (v instanceof Map) {
        const m = new Map();
        for (const [k, val] of v) m.set(deepClone(k), deepClone(val));
        return m;
    }
    if (v instanceof Set) {
        const s = new Set();
        for (const val of v) s.add(deepClone(val));
        return s;
    }
    if (typeof v.ext === 'number' && Buffer.isBuffer(v.data)) {
        return { ext: v.ext, data: Buffer.from(v.data) };
    }
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = deepClone(val);
    return out;
}

// ── ইনভেন্টরি ─────────────────────────────────────────────────────────────
/**
 * inventoryLocks(l1, l2) → [{kind, field, detail}]
 * kind: encryption | password-field | message | expiry | hwid | ssh-lock।
 * detail: {present:true, length} — ভ্যালু কখনো নয়।
 */
function inventoryLocks(l1, l2) {
    const out = [];
    for (const { field, kind } of L1_LOCK_FIELDS) {
        const v = getField(l1, field);
        if (v !== undefined && v !== null) {
            out.push({ kind, field, detail: { present: true, length: valueLength(v) } });
        }
    }
    // LockedAppConfig নেস্টেড ম্যাপ — বাস্তব পেলোডে L1 ফিল্ড এখানে থাকে।
    const appCfg = getField(l1, 'LockedAppConfig');
    if (appCfg && typeof appCfg === 'object') {
        for (const { field, kind } of L1_LOCK_FIELDS) {
            const v = getField(appCfg, field);
            if (v !== undefined && v !== null) {
                out.push({ kind, field: `LockedAppConfig.${field}`, detail: { present: true, length: valueLength(v) } });
            }
        }
        if (getField(appCfg, 'IsSshLocked') === true) {
            out.push({ kind: 'ssh-lock', field: 'LockedAppConfig.IsSshLocked', detail: { present: true } });
        }
    }
    if (getField(l1, 'IsSshLocked') === true) {
        out.push({ kind: 'ssh-lock', field: 'IsSshLocked', detail: { present: true } });
    }
    for (const cfgName of L2_CONFIGS) {
        const cfg = getField(l2, cfgName);
        if (!cfg || typeof cfg !== 'object') continue;
        for (const flag of LOCK_FLAG_FIELDS) {
            const v = getField(cfg, flag);
            if (v === true) {
                out.push({
                    kind: flag === 'IsSshLocked' ? 'ssh-lock' : 'encryption',
                    field: `${cfgName}.${flag}`,
                    detail: { present: true }
                });
            }
        }
    }
    // জেনেরিক রেস্ট্রিকশন ফ্ল্যাগ (অচেনা র‍্যাপারে থাকলে)।
    scanGenericLocks(l1, 'L1', out);
    scanGenericLocks(l2, 'L2', out);
    return out;
}

function hasLocks(l1, l2) {
    return inventoryLocks(l1, l2).length > 0;
}

// ── স্ট্রিপ ───────────────────────────────────────────────────────────────
/**
 * stripLocks(l1, l2) → {l1, l2, removed}
 * deep-clone করে: L1 থেকে Password/Message/ExpiredAtTimestamp/
 * HardwareIdList বাদ (রুটে বা LockedAppConfig-এর ভেতরে — যেখানেই
 * থাকুক); L1 IsSshLocked → false; L2-র তিন কনফিগে
 * IsEncrypted/IsLocked/IsSshLocked → false (থাকলে, false না হলে)।
 * টানেল ফিল্ড অপরিবর্তিত। আসল ম্যাপ ছোঁয়া হয় না।
 *
 * ⚠️ ASSUMED (গোল্ডেন নয়): ডিলিট-vs-false টার্গেট-মান (Password/
 * Message/ExpiredAtTimestamp/HardwareIdList মোছা; IsSshLocked/
 * IsEncrypted/IsLocked → false) শুধু লকড-সাইড ইনভেন্টরি থেকে অনুমান —
 * আসল আনলকড .dark-এর গোল্ডেন মান এখনো নেই (ডামি unlocked জোড়া
 * আসেনি)। আনলকড আউটপুটে মেয়াদ অনুপস্থিত থাকে, কখনো 0 নয়।
 * অচেনা ফিল্ড কখনো ডিলিট নয়; MessagePack টাইপ + কী-অর্ডার হুবহু থাকে
 * (Map deep-clone, ইনসারশন অর্ডার অপরিবর্তিত)।
 */
function stripLocks(l1, l2) {
    const l1c = deepClone(l1);
    const l2c = deepClone(l2);
    const removed = [];
    for (const { field, kind } of L1_LOCK_FIELDS) {
        const k = findKey(l1c, field);
        if (k !== undefined) {
            const len = valueLength(l1c instanceof Map ? l1c.get(k) : l1c[k]);
            deleteField(l1c, k);
            removed.push({ kind, field, detail: { action: 'removed', length: len } });
        }
    }
    // LockedAppConfig নেস্টেড ম্যাপ থেকে একই ফিল্ড সরানো।
    const appKey = findKey(l1c, 'LockedAppConfig');
    if (appKey !== undefined) {
        const app = l1c instanceof Map ? l1c.get(appKey) : l1c[appKey];
        if (app && typeof app === 'object') {
            for (const { field, kind } of L1_LOCK_FIELDS) {
                const k = findKey(app, field);
                if (k !== undefined) {
                    const len = valueLength(app instanceof Map ? app.get(k) : app[k]);
                    deleteField(app, k);
                    removed.push({ kind, field: `LockedAppConfig.${field}`, detail: { action: 'removed', length: len } });
                }
            }
            const sk = findKey(app, 'IsSshLocked');
            if (sk !== undefined) {
                const v = app instanceof Map ? app.get(sk) : app[sk];
                if (v !== false) {
                    setField(app, sk, false);
                    removed.push({ kind: 'ssh-lock', field: 'LockedAppConfig.IsSshLocked', detail: { action: 'set:false' } });
                }
            }
        }
    }
    // L1-রুট IsSshLocked → false।
    const rsk = findKey(l1c, 'IsSshLocked');
    if (rsk !== undefined) {
        const v = l1c instanceof Map ? l1c.get(rsk) : l1c[rsk];
        if (v !== false) {
            setField(l1c, rsk, false);
            removed.push({ kind: 'ssh-lock', field: 'IsSshLocked', detail: { action: 'set:false' } });
        }
    }
    for (const cfgName of L2_CONFIGS) {
        const ck = findKey(l2c, cfgName);
        if (ck === undefined) continue;
        const cfg = l2c instanceof Map ? l2c.get(ck) : l2c[ck];
        if (!cfg || typeof cfg !== 'object') continue;
        for (const flag of LOCK_FLAG_FIELDS) {
            const fk = findKey(cfg, flag);
            if (fk !== undefined) {
                const v = cfg instanceof Map ? cfg.get(fk) : cfg[fk];
                if (v !== false) {
                    setField(cfg, fk, false);
                    removed.push({
                        kind: flag === 'IsSshLocked' ? 'ssh-lock' : 'encryption',
                        field: `${cfgName}.${flag}`,
                        detail: { action: 'set:false' }
                    });
                }
            }
        }
    }
    // জেনেরিক রেস্ট্রিকশন ফ্ল্যাগ (অচেনা র‍্যাপারে থাকলে) — L1+L2 দুটোতেই।
    stripGenericLocks(l1c, 'L1', removed);
    stripGenericLocks(l2c, 'L2', removed);
    return { l1: l1c, l2: l2c, removed };
}

// ── ক্যাননিকাল পেলোড + হ্যাশ ──────────────────────────────────────────────
function stripLockFlags(cfg) {
    const isLockKey = (k) => LOCK_FLAG_FIELDS.some((f) => String(k).toLowerCase() === f.toLowerCase())
        || isGenericLockKey(k);
    if (cfg instanceof Map) {
        const m = new Map(cfg);
        for (const k of [...m.keys()]) {
            if (isLockKey(k)) m.delete(k);
        }
        return m;
    }
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg) && !Buffer.isBuffer(cfg)) {
        const o = { ...cfg };
        for (const k of Object.keys(o)) {
            if (isLockKey(k)) delete o[k];
        }
        return o;
    }
    return cfg;
}

/**
 * canonicalPayload(normalizedL2) → {InjectConfig, SshConfig, V2RayConfig}
 * (শুধু উপস্থিত কনফিগ; প্রতিটি থেকে লক-ফ্ল্যাগ বাদ)।
 * normalizedL2: Map বা plain-object — দুটোই চলে।
 */
function canonicalPayload(normalizedL2) {
    const out = {};
    for (const name of L2_CONFIGS) {
        const cfg = getField(normalizedL2, name);
        if (cfg === undefined) continue;
        out[name] = stripLockFlags(deepClone(cfg));
    }
    return out;
}

function mapKeyString(k) {
    if (typeof k === 'string') return k;
    if (Buffer.isBuffer(k)) return 'bin:' + k.toString('base64');
    if (typeof k === 'number' || typeof k === 'boolean') return String(k);
    if (k === null) return 'null';
    const s = canonicalStringify(k);
    return s === undefined ? String(k) : s;
}

/**
 * canonicalStringify(v) → deterministic JSON:
 * কী সর্ট রিকার্সিভ, Map → সর্টেড-কী অবজেক্ট, Buffer → `bin:<base64>`,
 * BigInt → String(v)+'n', undefined বাদ (অ্যারে-তে null)।
 */
function canonicalStringify(v) {
    if (v === undefined) return undefined;
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'number') return Number.isFinite(v) ? JSON.stringify(v) : 'null';
    if (t === 'bigint') return JSON.stringify(String(v) + 'n');
    if (t === 'string') return JSON.stringify(v);
    if (Buffer.isBuffer(v)) return JSON.stringify('bin:' + v.toString('base64'));
    if (v instanceof Uint8Array) return JSON.stringify('bin:' + Buffer.from(v).toString('base64'));
    if (v instanceof Date) return JSON.stringify(v.toISOString());
    if (Array.isArray(v)) {
        return '[' + v.map((el) => {
            const s = canonicalStringify(el);
            return s === undefined ? 'null' : s;
        }).join(',') + ']';
    }
    if (v instanceof Map) {
        const keys = [...v.keys()]
            .map((k) => ({ raw: k, str: mapKeyString(k) }))
            .sort((a, b) => (a.str < b.str ? -1 : a.str > b.str ? 1 : 0));
        const parts = [];
        for (const { raw, str } of keys) {
            const s = canonicalStringify(v.get(raw));
            if (s === undefined) continue;
            parts.push(JSON.stringify(str) + ':' + s);
        }
        return '{' + parts.join(',') + '}';
    }
    if (t === 'object') {
        const keys = Object.keys(v).sort();
        const parts = [];
        for (const k of keys) {
            const s = canonicalStringify(v[k]);
            if (s === undefined) continue;
            parts.push(JSON.stringify(k) + ':' + s);
        }
        return '{' + parts.join(',') + '}';
    }
    return undefined;
}

/** payloadSha256(normalizedL2) → hex (sha256 of canonicalStringify(canonicalPayload))। */
function payloadSha256(normalizedL2) {
    const s = canonicalStringify(canonicalPayload(normalizedL2)) || 'null';
    return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

module.exports = {
    inventoryLocks, stripLocks, hasLocks,
    canonicalPayload, canonicalStringify, payloadSha256,
    deepClone, getField, findKey,
    L1_LOCK_FIELDS, L2_CONFIGS, LOCK_FLAG_FIELDS,
    GENERIC_LOCK_KEYS, GENERIC_LOCK_LABELS
};
