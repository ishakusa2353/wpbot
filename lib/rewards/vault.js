'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — এনক্রিপ্টেড টোকেন ভল্ট।
 *
 * নীতি (Q4.১ + পুলিশ রিভিউ, রনি 2026-12-05 01:05):
 *  - স্টোর হয় শুধু সেশন টোকেন — AES-256-GCM, প্রতি-ইউজার (owner JID),
 *    প্রতি-অপারেটর। চাবি: MAYA_VAULT_KEY env (scrypt-ডেরাইভড); env না
 *    থাকলে টেস্ট-মাত্র কী (setKeyForTests) — প্রোডাকশনে env ছাড়া ভল্ট খোলে না।
 *  - OTP কখনো স্টোর নয় — OTP একবার ব্যবহারের পর মরে; ভল্টে OTP-জাতীয়
 *    কিছু লেখার চেষ্টা হলেও seal() প্রত্যাখ্যান করে।
 *  - PIN কখনো স্টোর নয় — অপারেটর ট্রান্সফার PIN-ও নয় (prompt-at-use)।
 *    bKash/Nagad PIN, কার্ড নম্বর, CVV — কখনো নয় (Class C নিষিদ্ধ)।
 *    seal() কী-নাম দেখে otp/pin/bkash/nagad/card/cvv/secret/password
 *    জাতীয় ফিল্ড পেলেই throw করে — ভুলেও যাতে ডিস্কে না যায়।
 *  - এক-ট্যাপ revoke: revoke(operator) / revokeAll() — টোকেন মুছে যায়।
 *
 * স্টোরেজ-সততা: Railway-তে persistent disk নেই — data/ রিডিপ্লয়ে মুছে
 * যায়। তাই ফাইল-ব্যাকএন্ড শুধু বিল্ড/টেস্ট ও লোকাল ব্যবহারের জন্য; D5
 * সিদ্ধান্ত (Prime, 2026-12-06 14:10) = Supabase — `'supabase'`
 * ব্যাকএন্ডে সিঙ্ক ফাংশনগুলো সৎভাবে ব্যর্থ হয় (async API ব্যবহার
 * করতে বলে); `storeSessionAsync/getSessionAsync/...` রুট করে —
 * ফাইল হলে সিঙ্ক-ইমপ্লি, Supabase হলে lib/rewards/supabaseVault
 * (REST, সিল করা এন্ট্রি-মাত্র)। কমান্ড স্তর async API ব্যবহার করে।
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { atomicWriteJson, readJson } = require('../mayaAtomicStore');
const supabaseVault = require('./supabaseVault');

const FORBIDDEN_KEYS = /(otp|pin|bkash|nagad|card|cvv|secret|password|passwd|pwd)/i;

let _dataDir = null; // টেস্ট-ওভাররাইড; null = process.cwd()/data/rewards
let _testKey = null;
let _backend = 'file';

// ব্যাকএন্ড: টেস্ট-ওভাররাইড (setBackendForTests) না থাকলে env দেখা হয় —
// REWARDS_VAULT_BACKEND=supabase (D5, Prime 2026-12-06 14:10) হলে
// Supabase; নইলে ফাইল। Railway env-এ একটাই ভ্যারিয়েবল বদলাতে হবে।
function currentBackend() {
    if (_backend && _backend !== 'file') return _backend;
    return process.env.REWARDS_VAULT_BACKEND === 'supabase' ? 'supabase' : 'file';
}

function setDataDirForTests(dir) { _dataDir = dir || null; }
function setKeyForTests(keyHex) { _testKey = keyHex || null; }
function setBackendForTests(backend) { _backend = backend || 'file'; }
function getBackend() { return currentBackend(); }

function dataDir() {
    return _dataDir || path.join(process.cwd(), 'data', 'rewards');
}
function vaultPath() { return path.join(dataDir(), 'vault.json'); }

function getMasterKey() {
    if (_testKey) {
        const buf = Buffer.from(String(_testKey), 'hex');
        if (buf.length === 32) return buf;
        throw new Error('টেস্ট-কী ৩২ বাইট (৬৪ hex) হতে হবে।');
    }
    const envKey = process.env.MAYA_VAULT_KEY;
    if (!envKey) throw new Error('MAYA_VAULT_KEY env নেই — ভল্ট খোলা যাবে না (প্রোডাকশনে env বাধ্যতামূলক)।');
    // scrypt-ডেরাইভড: env-এর মান সরাসরি চাবি নয়, লবণসহ ডেরাইভ হয়।
    return crypto.scryptSync(String(envKey), 'maya-rewards-vault-v1', 32);
}

function assertNoSensitiveFields(obj, where) {
    const seen = [];
    const walk = (v, trail) => {
        if (v && typeof v === 'object') {
            for (const [k, val] of Object.entries(v)) {
                if (FORBIDDEN_KEYS.test(k)) seen.push(trail + k);
                walk(val, trail + k + '.');
            }
        }
    };
    walk(obj, '');
    if (seen.length > 0) {
        throw new Error(`ভল্টে নিষিদ্ধ ফিল্ড (${where}): ${seen.join(', ')} — OTP/PIN/কার্ড কখনো স্টোর হয় না।`);
    }
}

function seal(plainObj) {
    assertNoSensitiveFields(plainObj, 'seal');
    const key = getMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plain = Buffer.from(JSON.stringify(plainObj), 'utf8');
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { v: 1, alg: 'aes-256-gcm', iv: iv.toString('hex'), tag: tag.toString('hex'), data: enc.toString('hex') };
}

function unseal(sealed) {
    if (!sealed || sealed.v !== 1 || sealed.alg !== 'aes-256-gcm') throw new Error('ভল্ট এন্ট্রি চেনা যাচ্ছে না।');
    const key = getMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'hex'));
    const plain = Buffer.concat([
        decipher.update(Buffer.from(sealed.data, 'hex')),
        decipher.final()
    ]).toString('utf8');
    return JSON.parse(plain);
}

function loadVaultFile() {
    if (currentBackend() === 'supabase') {
        // সিঙ্ক-পড়া নয় — Supabase REST async; async API ব্যবহার করো।
        throw new Error('Supabase ভল্ট সিঙ্ক-পড়া যায় না — getSessionAsync/storeSessionAsync (async API) ব্যবহার করো।');
    }
    if (currentBackend() !== 'file') throw new Error(`অজানা ভল্ট ব্যাকএন্ড: ${currentBackend()}`);
    const data = readJson(vaultPath(), { entries: {} });
    if (!data || typeof data !== 'object' || typeof data.entries !== 'object') return { entries: {} };
    return data;
}

function saveVaultFile(data) {
    if (currentBackend() === 'supabase') {
        throw new Error('Supabase ভল্ট সিঙ্ক-লেখা যায় না — storeSessionAsync (async API) ব্যবহার করো।');
    }
    if (currentBackend() !== 'file') throw new Error(`অজানা ভল্ট ব্যাকএন্ড: ${currentBackend()}`);
    return atomicWriteJson(vaultPath(), data);
}

function entryKey(userId, operatorId) {
    return `${String(userId)}::${String(operatorId)}`;
}

// সেশন-রেকর্ডের পরিষ্কার রূপ — শুধু সাদা-তালিকাভুক্ত ফিল্ড (টোকেন +
// মেটাডাটা)। OTP/PIN-জাতীয় কিছু থাকলে seal() আগেই থামাবে।
// refreshToken/deviceId/lastRefreshAt: RYZE অ্যাডাপ্টারের জন্য (payload 89)।
function buildCleanRecord(record, operatorId) {
    const clean = {
        token: record.token,
        number: record.number ? String(record.number) : null,
        createdAt: record.createdAt || Date.now(),
        expiresAt: record.expiresAt || null,
        operator: operatorId
    };
    if (typeof record.refreshToken === 'string' && record.refreshToken) clean.refreshToken = record.refreshToken;
    if (typeof record.deviceId === 'string' && record.deviceId) clean.deviceId = record.deviceId;
    if (Number.isFinite(Number(record.lastRefreshAt))) clean.lastRefreshAt = Number(record.lastRefreshAt);
    return clean;
}

// সেশন টোকেন জমা — শুধু টোকেন + মেটাডাটা; OTP/PIN এলে seal() নিজেই থামাবে।
function storeSession(userId, operatorId, record) {
    if (!record || typeof record.token !== 'string' || !record.token) {
        throw new Error('সেশন টোকেন ছাড়া ভল্টে কিছু জমা হয় না।');
    }
    // fail-closed: রেকর্ডে OTP/PIN-জাতীয় কী থাকলে চুপচাপ ফেলে দেওয়া নয় —
    // স্পষ্ট এরর (কলারকে জানাতে হবে যে সে নিষিদ্ধ জিনিস পাঠাচ্ছে)।
    for (const k of Object.keys(record)) {
        if (FORBIDDEN_KEYS.test(k)) {
            throw new Error(`ভল্টে নিষিদ্ধ ফিল্ড (storeSession): ${k} — OTP/PIN/কার্ড কখনো স্টোর হয় না।`);
        }
    }
    const clean = buildCleanRecord(record, operatorId);
    const vault = loadVaultFile();
    vault.entries[entryKey(userId, operatorId)] = seal(clean);
    saveVaultFile(vault);
    return true;
}

function getSession(userId, operatorId) {
    const vault = loadVaultFile();
    const sealed = vault.entries[entryKey(userId, operatorId)];
    if (!sealed) return null;
    try {
        return unseal(sealed);
    } catch {
        return { corrupt: true };
    }
}

function hasSession(userId, operatorId) {
    const s = getSession(userId, operatorId);
    return !!s && !s.corrupt;
}

// এক-ট্যাপ revoke — টোকেন মুছে যায়; অপারেটর অ্যাপ থেকেও সেশন শেষ করার
// নির্দেশনা কমান্ড স্তরে দেওয়া হয়।
function revoke(userId, operatorId) {
    const vault = loadVaultFile();
    const key = entryKey(userId, operatorId);
    const existed = !!vault.entries[key];
    delete vault.entries[key];
    saveVaultFile(vault);
    return existed;
}

function revokeAll(userId) {
    const vault = loadVaultFile();
    const prefix = `${String(userId)}::`;
    let n = 0;
    for (const k of Object.keys(vault.entries)) {
        if (k.startsWith(prefix)) { delete vault.entries[k]; n += 1; }
    }
    saveVaultFile(vault);
    return n;
}

function listOperators(userId) {
    const vault = loadVaultFile();
    const prefix = `${String(userId)}::`;
    return Object.keys(vault.entries)
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length));
}

// ——— Async API (ব্যাকএন্ড-অজ্ঞেয় — D5 Supabase) ———
// 'file' হলে উপরের সিঙ্ক-ইমপ্লি; 'supabase' হলে Supabase REST
// (সিল করা এন্ট্রি-মাত্র; env কনফিগ না থাকলে fail-closed)।
// কমান্ড স্তর + RYZE অ্যাডাপ্টার এই async API ব্যবহার করে।

function setSupabaseFetchForTests(fn) { supabaseVault.setFetchForTests(fn); }

async function storeSessionAsync(userId, operatorId, record) {
    if (!record || typeof record.token !== 'string' || !record.token) {
        throw new Error('সেশন টোকেন ছাড়া ভল্টে কিছু জমা হয় না।');
    }
    for (const k of Object.keys(record)) {
        if (FORBIDDEN_KEYS.test(k)) {
            throw new Error(`ভল্টে নিষিদ্ধ ফিল্ড (storeSessionAsync): ${k} — OTP/PIN/কার্ড কখনো স্টোর হয় না।`);
        }
    }
    if (currentBackend() === 'supabase') {
        const sealed = seal(buildCleanRecord(record, operatorId));
        await supabaseVault.putEntry({}, userId, operatorId, sealed);
        return true;
    }
    return storeSession(userId, operatorId, record);
}

async function getSessionAsync(userId, operatorId) {
    if (currentBackend() === 'supabase') {
        const sealed = await supabaseVault.getEntry({}, userId, operatorId);
        if (!sealed) return null;
        try { return unseal(sealed); } catch { return { corrupt: true }; }
    }
    return getSession(userId, operatorId);
}

async function hasSessionAsync(userId, operatorId) {
    const s = await getSessionAsync(userId, operatorId);
    return !!s && !s.corrupt;
}

async function revokeAsync(userId, operatorId) {
    if (currentBackend() === 'supabase') {
        await supabaseVault.deleteEntry({}, userId, operatorId);
        return true;
    }
    return revoke(userId, operatorId);
}

async function revokeAllAsync(userId) {
    if (currentBackend() === 'supabase') {
        const ops = await supabaseVault.listOperators({}, userId);
        for (const op of ops) await supabaseVault.deleteEntry({}, userId, op);
        return ops.length;
    }
    return revokeAll(userId);
}

async function listOperatorsAsync(userId) {
    if (currentBackend() === 'supabase') return supabaseVault.listOperators({}, userId);
    return listOperators(userId);
}

module.exports = {
    setDataDirForTests,
    setKeyForTests,
    setBackendForTests,
    getBackend,
    dataDir,
    vaultPath,
    seal,
    unseal,
    storeSession,
    getSession,
    hasSession,
    revoke,
    revokeAll,
    listOperators,
    setSupabaseFetchForTests,
    storeSessionAsync,
    getSessionAsync,
    hasSessionAsync,
    revokeAsync,
    revokeAllAsync,
    listOperatorsAsync
};
