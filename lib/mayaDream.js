'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — Dream consolidation pass।
 *
 * ধারণার উৎস: nanobot `agent/dream.py` (run_dream — রাতে হিস্ট্রি থেকে
 * স্থায়ী মেমোরি) + `agent/memory.py` (history cursor)। Python কোড কিছুই
 * নেওয়া হয়নি — Maya-র সংস্করণ নতুন করে CJS-এ লেখা, এবং nanobot-এর
 * LLM-নির্ভর distillation-এর বদলে প্রথমে নির্ধারক (deterministic) নিয়মে
 * তথ্য তোলা হয় — কোনো API কল ছাড়াই dream pass চলে।
 *
 * চুক্তি:
 *  - runDreamPass({ turns }) — turns: [{ role, text, chatId, ts }]।
 *    extractFacts() নিয়মে তথ্য তোলে (রেট, "মনে রেখো", নাম, ভাষা-পছন্দ,
 *    সার্ভিস-কথা), আগের তথ্যের সাথে ডিডুপ করে data/dream-memory.json-এ
 *    জমায়, cursor এগিয়ে নেয়। LLM দিয়ে গভীর সারাংশ তোলা wiring-এর
 *    কাজ (M6-WIRING.md) — এই পাসে কোনো LLM কল নেই।
 *  - compactTurns(turns) — পুরোনো টার্নগুলোকে সারাংশ + তথ্যে গুটিয়ে
 *    সাম্প্রতিক N টার্ন রাখে (`.compact`-এর ইঞ্জিন)।
 *  - loadTurnsFromMemoryFile() — data/chatbot_memory.json থেকে best-effort
 *    টার্ন তোলা (ফাইল না থাকলে/আকৃতি অচেনা হলে [] — কখনো throw নয়)।
 *  - শিডিউল হুকআপ wiring-এর কাজ; runDreamPass() শিডিউলার থেকে ডাকা যায়।
 *  - dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 */

const fs = require('fs');
const path = require('path');
const { atomicWriteJson, readJson, withFileLock } = require('./mayaAtomicStore');

const DREAM_FILE = 'dream-memory.json';
const COMPACTED_DIR_NAME = 'compacted';
const MAX_FACTS_PER_PASS = 200;
const MAX_STORED_FACTS = 1000;
const DEFAULT_KEEP_RECENT = 20;

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function _unwrapState(parsed, fallback) {
    if (parsed && typeof parsed === 'object' && parsed.payload !== undefined && parsed.version !== undefined) {
        return parsed.payload;
    }
    if (parsed && typeof parsed === 'object') return parsed;
    return fallback;
}

function _dreamFile(opts) {
    return path.join(resolveDataDir(opts), DREAM_FILE);
}

function _normKey(text) {
    return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function _cleanLine(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

// --- নির্ধারক তথ্য-তোলা ---------------------------------------------------------
const RATE_RE = /([\d০-৯][\d০-৯,]*)\s*(?:টাকা|৳|taka)/i; // বাংলা সংখ্যাও ধরে (১০০০ টাকা)
const REMEMBER_RE = /মনে\s*(রেখো|রাখো|রাখিস|রেখো|রাখবে)/;
const NAME_RE = /আমার নাম\s+([^\s,।!?\n]{2,30})/;
const LANG_BN_RE = /বাংলায়\s*(বলো|লেখো|উত্তর\s*দাও|কথা\s*বলো)/;
const LANG_EN_RE = /(?:ইংরেজিতে|english-?(?:এ|তে)?)\s*(বলো|লেখো|উত্তর\s*দাও|কথা\s*বলো|reply|answer)/i;
const SERVICE_RE = /(সার্ভিস|অর্ডার|কাজ\s*(করব|চাই|দরকার|লাগবে)|বুকিং)/;

function extractFacts(turns) {
    const list = Array.isArray(turns) ? turns : [];
    const out = [];
    const seen = new Set();
    function push(kind, text, turn, confidence) {
        const clean = _cleanLine(text);
        if (!clean || clean.length < 4) return;
        const key = kind + '|' + _normKey(clean);
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ kind, text: clean, chatId: turn.chatId || '', ts: turn.ts || 0, confidence });
        if (out.length >= MAX_FACTS_PER_PASS) return;
    }
    for (const turn of list) {
        if (!turn || typeof turn.text !== 'string') continue;
        const lines = turn.text.split('\n').map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
            if (RATE_RE.test(line)) push('rate', line, turn, 0.8);
            if (REMEMBER_RE.test(line)) push('remember', line, turn, 1.0);
            const nm = NAME_RE.exec(line);
            if (nm) push('name', 'নাম: ' + nm[1], turn, 1.0);
            if (LANG_BN_RE.test(line)) push('language', 'ভাষা পছন্দ: বাংলা', turn, 1.0);
            else if (LANG_EN_RE.test(line)) push('language', 'ভাষা পছন্দ: ইংরেজি', turn, 1.0);
            if (SERVICE_RE.test(line)) push('service', line, turn, 0.8);
        }
        if (out.length >= MAX_FACTS_PER_PASS) break;
    }
    return out;
}

function getDreamStatus(opts) {
    const state = _unwrapState(readJson(_dreamFile(opts), null), { facts: [], cursor: 0, lastRunAt: 0, runs: 0 });
    return {
        totalFacts: Array.isArray(state.facts) ? state.facts.length : 0,
        lastRunAt: state.lastRunAt || 0,
        cursor: state.cursor || 0,
        runs: state.runs || 0
    };
}

async function runDreamPass(input) {
    const opts = input || {};
    const turns = Array.isArray(opts.turns) ? opts.turns : [];
    const file = _dreamFile(opts);
    const now = Number(opts.now || Date.now());
    return withFileLock(file, () => {
        const state = _unwrapState(readJson(file, null), { facts: [], cursor: 0, lastRunAt: 0, runs: 0 });
        if (!Array.isArray(state.facts)) state.facts = [];
        const known = new Set(state.facts.map((f) => (f.kind || '') + '|' + _normKey(f.text || '')));
        const fresh = extractFacts(turns).filter((f) => {
            const key = f.kind + '|' + _normKey(f.text);
            if (known.has(key)) return false;
            known.add(key);
            return true;
        });
        let cursor = state.cursor || 0;
        for (const t of turns) {
            if (t && typeof t.ts === 'number' && t.ts > cursor) cursor = t.ts;
        }
        const merged = [...state.facts, ...fresh.map((f) => ({ ...f, addedAt: now }))];
        const kept = merged.slice(-MAX_STORED_FACTS);
        const next = {
            facts: kept,
            cursor: turns.length ? cursor : (state.cursor || 0),
            lastRunAt: now,
            runs: (state.runs || 0) + 1
        };
        const ok = atomicWriteJson(file, next, { envelope: true });
        return {
            ok,
            hadInput: turns.length > 0,
            added: fresh.length,
            total: kept.length,
            cursor: next.cursor,
            runs: next.runs
        };
    });
}

// --- কমপ্যাকশন ------------------------------------------------------------------
function compactTurns(turns, opts) {
    const list = Array.isArray(turns) ? turns : [];
    const keepRecent = Math.max(1, Math.min(Number((opts && opts.keepRecent) || DEFAULT_KEEP_RECENT), 100));
    if (list.length <= keepRecent) {
        return { recent: list, summary: null, before: list.length, after: list.length };
    }
    const older = list.slice(0, list.length - keepRecent);
    const recent = list.slice(list.length - keepRecent);
    const facts = extractFacts(older);
    const spanStart = older[0] && older[0].ts ? new Date(older[0].ts).toISOString().slice(0, 10) : '';
    const spanEnd = older[older.length - 1] && older[older.length - 1].ts
        ? new Date(older[older.length - 1].ts).toISOString().slice(0, 10) : '';
    const lines = ['আগের ' + older.length + ' টা বার্তার সারাংশ' + (spanStart ? ' (' + spanStart + (spanEnd && spanEnd !== spanStart ? ' → ' + spanEnd : '') + ')' : '') + ':'];
    if (facts.length) {
        for (const f of facts.slice(0, 10)) lines.push('• [' + f.kind + '] ' + f.text);
    } else {
        lines.push('• বিশেষ কোনো তথ্য (রেট/নাম/পছন্দ) পাওয়া যায়নি।');
    }
    return {
        recent,
        summary: { olderCount: older.length, facts, text: lines.join('\n') },
        before: list.length,
        after: recent.length + 1
    };
}

// data/chatbot_memory.json থেকে best-effort টার্ন তোলা — ফাইল/আকৃতি অচেনা
// হলে [] ফেরে (কখনো throw নয়)। আসল memoryEngine-সংযোগ wiring-এর কাজ।
function loadTurnsFromMemoryFile(opts) {
    const file = path.join(resolveDataDir(opts), 'chatbot_memory.json');
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
    const out = [];
    function walk(node, chatId) {
        if (!node || out.length >= 200) return;
        if (Array.isArray(node)) { for (const x of node) walk(x, chatId); return; }
        if (typeof node !== 'object') return;
        if (typeof node.text === 'string' || typeof node.content === 'string') {
            const role = typeof node.role === 'string' ? node.role : 'user';
            out.push({
                role,
                text: String(node.text || node.content || ''),
                chatId: chatId || (typeof node.chatId === 'string' ? node.chatId : ''),
                ts: typeof node.ts === 'number' ? node.ts : (typeof node.timestamp === 'number' ? node.timestamp : 0)
            });
            return;
        }
        for (const [k, v] of Object.entries(node)) {
            walk(v, chatId || (typeof k === 'string' && (k.includes('@') || k.includes('-')) ? k : chatId));
        }
    }
    walk(parsed, '');
    return out.filter((t) => t.text.trim());
}

module.exports = {
    DREAM_FILE,
    COMPACTED_DIR_NAME,
    DEFAULT_KEEP_RECENT,
    resolveDataDir,
    extractFacts,
    getDreamStatus,
    runDreamPass,
    compactTurns,
    loadTurnsFromMemoryFile
};
