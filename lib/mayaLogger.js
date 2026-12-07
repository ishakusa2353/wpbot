'use strict';
/**
 * Maya M4 — message logger helper (lib/mayaLogger.js)।
 * XLICON logger.js-এর in-memory `active` ফ্ল্যাগের বদলে Maya-তে অন/অফ অবস্থা
 * lib/index userGroupData.json-এর `mayaLogger` কী-তে সংরক্ষিত হয় (রিস্টার্টেও থাকে)।
 * লগ এন্ট্রি data/maya-logger.jsonl-এ এক লাইন এক JSON হিসেবে জমা হয়, সর্বোচ্চ
 * 512KB — তার বেশি হলে শেষ 100 লাইন রেখে ঘোরানো (rotation) হয়, ফাইল কখনো
 * সীমাহীন বাড়ে না। মেমরিতে শেষ 200 এন্ট্রির রিং বাফারও থাকে (.logger recent)।
 * নোট: ইনকামিং মেসেজ ধরে লগে লেখার enforcement-হুক main.js-ওয়্যারিংয়ের কাজ
 * (M4-বাইরে); এই মডিউল শুধু অবস্থা + লেখার API দেয়।
 * Tier-0 (শুধু ওনার)। চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
 */
const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 200;
const MAX_FILE_BYTES = 512 * 1024;
const LOG_FILE = path.join(process.cwd(), 'data', 'maya-logger.jsonl');

const memoryEntries = [];
let memoryEnabled = false;

function loadStore() {
    try {
        const idx = require('./index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}

function isEnabled() {
    const store = loadStore();
    if (store) return Boolean(store.data && store.data.mayaLogger);
    return memoryEnabled;
}

function setEnabled(value) {
    const on = Boolean(value);
    const store = loadStore();
    if (store) {
        store.data.mayaLogger = on;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryEnabled = on;
    return true;
}

function logMessage(entry) {
    if (!isEnabled()) return false;
    const rec = {
        ts: Date.now(),
        from: String((entry && entry.from) || '').slice(0, 128),
        type: String((entry && entry.type) || '').slice(0, 64),
        text: String((entry && entry.text) || '').slice(0, 500)
    };
    memoryEntries.push(rec);
    if (memoryEntries.length > MAX_ENTRIES) memoryEntries.splice(0, memoryEntries.length - MAX_ENTRIES);
    try {
        const dir = path.dirname(LOG_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_FILE_BYTES) {
            const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n');
            fs.writeFileSync(LOG_FILE, lines.slice(-100).join('\n') + '\n');
        }
        fs.appendFileSync(LOG_FILE, JSON.stringify(rec) + '\n');
    } catch {}
    return true;
}

function getRecent(count) {
    const n = Math.max(1, Math.min(50, Number(count) || 10));
    return memoryEntries.slice(-n);
}

module.exports = { isEnabled, setEnabled, logMessage, getRecent, MAX_ENTRIES, LOG_FILE };
