'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — কনসেন্ট স্টোর (per-user)।
 *
 * দুই স্তরের কনফার্ম (Q6.৩):
 *  স্তর ১ — ফিচার-অনুমতি: প্রথমবার কোনো ফিচার চালু করলে স্পষ্ট অনুমতি
 *          (`.rewards allow <ফিচার>`)। অনুমতি ছাড়া টাকার কাজ চলে না।
 *  স্তর ২ — লেনদেন-কনফার্ম: প্রতিটা টাকার লেনদেনের আগে পরিমাণ + নম্বর +
 *          প্যাক দেখিয়ে কনফার্ম কোড (৫ মিনিটের TTL)।
 *
 * per-user: প্রতিটা ইউজারের কনসেন্ট আলাদা এন্ট্রিতে থাকে — অন্যের
 * কনসেন্ট/লেজার কখনো পড়া হয় না (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)।
 * স্টোরেজ: data/rewards/consent.json (atomic store)। মুছলে
 * `.rewards wipe` পুরো ইউজার-এন্ট্রি মুছে ফেলে।
 */

const { atomicWriteJson, readJson } = require('../mayaAtomicStore');
const path = require('node:path');

let _dataDir = null;
function setDataDirForTests(dir) { _dataDir = dir || null; }
function dataDir() { return _dataDir || path.join(process.cwd(), 'data', 'rewards'); }
function consentPath() { return path.join(dataDir(), 'consent.json'); }

const MONEY_FEATURES = Object.freeze(['transfer', 'pack', 'recharge', 'autorenew', 'redeem', 'claim']);

function loadAll() {
    const data = readJson(consentPath(), { users: {} });
    if (!data || typeof data !== 'object' || typeof data.users !== 'object') return { users: {} };
    return data;
}
function saveAll(data) { return atomicWriteJson(consentPath(), data); }

function getConsent(userId) {
    const all = loadAll();
    const c = all.users[String(userId)];
    if (!c) return { enabled: false, allowed: {} };
    return { enabled: !!c.enabled, allowed: { ...(c.allowed || {}) } };
}

function setEnabled(userId, enabled) {
    const all = loadAll();
    const key = String(userId);
    all.users[key] = { ...(all.users[key] || { allowed: {} }), enabled: !!enabled };
    saveAll(all);
    return getConsent(userId);
}

function allowFeature(userId, feature) {
    if (!MONEY_FEATURES.includes(feature)) return { ok: false, reason: `অজানা ফিচার: ${feature} (চেনা: ${MONEY_FEATURES.join(', ')})` };
    const all = loadAll();
    const key = String(userId);
    const cur = all.users[key] || { enabled: true, allowed: {} };
    cur.enabled = true;
    cur.allowed = { ...(cur.allowed || {}), [feature]: true };
    all.users[key] = cur;
    saveAll(all);
    return { ok: true };
}

function isAllowed(userId, feature) {
    const c = getConsent(userId);
    return c.enabled && c.allowed[feature] === true;
}

function deleteUserConsent(userId) {
    const all = loadAll();
    const existed = !!all.users[String(userId)];
    delete all.users[String(userId)];
    saveAll(all);
    return existed;
}

module.exports = {
    MONEY_FEATURES,
    setDataDirForTests,
    dataDir,
    consentPath,
    getConsent,
    setEnabled,
    allowFeature,
    isAllowed,
    deleteUserConsent
};
