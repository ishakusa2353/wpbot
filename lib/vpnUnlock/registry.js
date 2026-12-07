'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/registry.js — E4 duplicate + expiry রেজিস্ট্রি (শুধু হ্যাশ)।
 *
 * স্টোর হয় শুধু { sha256(canonicalDecodedJson), protocol, expiryTime|null,
 * firstSeen, count } — কনফিগ কনটেন্ট / credential / host কখনো persist নয়।
 * লেখার পথ: lib/mayaAtomicStore (রেপোর একমাত্র লেখার পথ, origStore নিয়ম)।
 * ডিফল্ট রুট: data/orig/vpnUnlock/ — টেস্টে opts.rootDir দিয়ে override।
 */
const fs = require('fs');
const path = require('path');

const atomicStore = (() => {
    try { return require('../mayaAtomicStore'); } catch { return null; }
})();

function registryPath(rootDir) {
    const root = String(rootDir || path.join(process.cwd(), 'data', 'orig', 'vpnUnlock'));
    return path.join(root, 'registry.json');
}

function readRegistry(rootDir) {
    const file = registryPath(rootDir);
    if (atomicStore && typeof atomicStore.readJson === 'function') {
        try { return atomicStore.readJson(file, { entries: [] }) || { entries: [] }; } catch { return { entries: [] }; }
    }
    try {
        if (!fs.existsSync(file)) return { entries: [] };
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && Array.isArray(parsed.entries) ? parsed : { entries: [] };
    } catch { return { entries: [] }; }
}

function writeRegistry(data, rootDir) {
    const file = registryPath(rootDir);
    if (atomicStore && typeof atomicStore.atomicWriteJson === 'function') {
        return atomicStore.atomicWriteJson(file, data, { envelope: false });
    }
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch { return false; }
}

/** সফল ডিকোডের পর শুধু-হ্যাশ এন্ট্রি রেকর্ড করো। */
function recordUnlock({ sha256, protocol, expiryTime }, opts = {}) {
    const hash = String(sha256 || '');
    if (!hash) return null;
    const reg = readRegistry(opts.rootDir);
    const now = Date.now();
    const found = reg.entries.find((e) => e.sha256 === hash);
    if (found) {
        found.count = (found.count || 1) + 1;
        found.lastSeen = now;
        if (expiryTime != null) found.expiryTime = expiryTime;
    } else {
        reg.entries.push({
            sha256: hash, protocol: String(protocol || 'unknown'),
            expiryTime: expiryTime != null ? expiryTime : null,
            firstSeen: now, lastSeen: now, count: 1
        });
    }
    writeRegistry(reg, opts.rootDir);
    return found || reg.entries[reg.entries.length - 1];
}

function lookupUnlock(sha256, opts = {}) {
    const reg = readRegistry(opts.rootDir);
    return reg.entries.find((e) => e.sha256 === String(sha256 || '')) || null;
}

/** 7 দিনের মধ্যে মেয়াদ শেষ হতে যাওয়া এন্ট্রি (শুধু হ্যাশ + তারিখ)। */
function listExpiringSoon(days = 7, opts = {}) {
    const reg = readRegistry(opts.rootDir);
    const horizon = Date.now() + days * 24 * 60 * 60 * 1000;
    return reg.entries
        .filter((e) => e.expiryTime != null && e.expiryTime > Date.now() && e.expiryTime <= horizon)
        .map((e) => ({ sha256: e.sha256.slice(0, 8), protocol: e.protocol, expiryTime: e.expiryTime, count: e.count }));
}

function registryStats(opts = {}) {
    const reg = readRegistry(opts.rootDir);
    return { total: reg.entries.length, expiringSoon: listExpiringSoon(7, opts).length };
}

module.exports = { registryPath, readRegistry, writeRegistry, recordUnlock, lookupUnlock, listExpiringSoon, registryStats };
