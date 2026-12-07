'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — রিডিম গোল স্টোর (per-user)।
 *
 * স্মার্ট রিডিম গোল (Q7-7): Prime গোল ঠিক করেন ("Go Pack 1GB"), Maya
 * হিসাব রাখে, গোল পূর্ণ হলে জানায়। per-user — অন্যের গোল কখনো পড়া হয়
 * না (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)। স্টোরেজ: data/rewards/goals.json।
 * মুছলে `.rewards wipe` পুরো ইউজার-গোল মুছে ফেলে।
 */

const { atomicWriteJson, readJson } = require('../mayaAtomicStore');
const path = require('node:path');

let _dataDir = null;
function setDataDirForTests(dir) { _dataDir = dir || null; }
function dataDir() { return _dataDir || path.join(process.cwd(), 'data', 'rewards'); }
function goalsPath() { return path.join(dataDir(), 'goals.json'); }

function loadAll() {
    const data = readJson(goalsPath(), { users: {} });
    if (!data || typeof data !== 'object' || typeof data.users !== 'object') return { users: {} };
    return data;
}
function saveAll(data) { return atomicWriteJson(goalsPath(), data); }

function getGoals(userId) {
    const all = loadAll();
    const list = all.users[String(userId)];
    return Array.isArray(list) ? list : [];
}

function setGoal(userId, goal) {
    const all = loadAll();
    const key = String(userId);
    const list = Array.isArray(all.users[key]) ? all.users[key] : [];
    const id = `goal_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
    const full = {
        id,
        operator: String(goal.operator || ''),
        targetId: String(goal.targetId || ''),
        targetLabel: String(goal.targetLabel || ''),
        coinsNeeded: Number(goal.coinsNeeded) || 0,
        createdAt: Date.now()
    };
    list.push(full);
    all.users[key] = list;
    saveAll(all);
    return full;
}

function removeGoal(userId, goalId) {
    const all = loadAll();
    const key = String(userId);
    const list = Array.isArray(all.users[key]) ? all.users[key] : [];
    const next = list.filter((g) => g.id !== goalId);
    if (next.length === list.length) return false;
    all.users[key] = next;
    saveAll(all);
    return true;
}

function deleteUserGoals(userId) {
    const all = loadAll();
    const existed = Array.isArray(all.users[String(userId)]) && all.users[String(userId)].length > 0;
    delete all.users[String(userId)];
    saveAll(all);
    return existed;
}

module.exports = { setDataDirForTests, dataDir, goalsPath, getGoals, setGoal, removeGoal, deleteUserGoals };
