'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — ফাইল-ভিত্তিক নলেজ বেস (BM25-ধরনের খোঁজ)।
 *
 * ধারণার উৎস: botpress `plugins/knowledge/` — প্রশ্ন থেকে প্যাসেজ খুঁজে
 * উত্তর দেওয়া। Botpress-এর LLM-নির্ভর `searchFiles` নয় — Maya-র সংস্করণ
 * সম্পূর্ণ লোকাল: Markdown নোট ফাইল → প্যাসেজ → BM25 স্কোর। ভেক্টর DB নেই
 * (৪ GB হোস্টে অপ্রয়োজনীয় ভার), কোনো নেটওয়ার্ক কল নেই।
 *
 * lib/knowledgeEngine.js-এর সাথে পার্থক্য (ডুপ্লিকেট নয়):
 *  - knowledgeEngine: data/knowledge.json-এর কিউরেটেড এন্ট্রি (সার্ভিস/
 *    পরিচয়/লিড-CRM) + নিজস্ব retrieve()।
 *  - mayaKnowledge: Prime-র নিজের ফ্রি-ফর্ম নোট ফাইল (data/kb/*.md),
 *    BM25 র‍্যাঙ্কিং, ফাইল+লাইন রেফারেন্সসহ প্যাসেজ ফেরত দেয়।
 *    `.kb ask` wiring-এ দুটোকে পরপর জিজ্ঞেস করা যাবে (M6-WIRING.md)।
 *
 * dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 * নোট ডিরেক্টরি: <dataDir>/kb — ব্যবহারকারীর নোট; merge-এ .gitignore-এ
 * `data/kb/*.md` + `!data/kb/maya-porichoy.md` (সিড নোট) যোগ করতে হবে।
 */

const fs = require('fs');
const path = require('path');

const NOTES_DIR_NAME = 'kb';
const MAX_PASSAGE_CHARS = 600;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function resolveNotesDir(opts) {
    if (opts && typeof opts.notesDir === 'string' && opts.notesDir) return opts.notesDir;
    return path.join(resolveDataDir(opts), NOTES_DIR_NAME);
}

// Unicode-সচেতন টোকেনাইজার — বাংলা + লাতিন দুটোই ধরে; ২ অক্ষরের কম
// টোকেন বাদ (নয়েজ কমে, BM25 স্থিতিশীল থাকে)।
function tokenize(text) {
    const src = String(text == null ? '' : text).toLowerCase();
    // \p{M} জরুরি — বাংলার স্বরচিহ্ন (ূ, া, ো …) combining mark; না
    // থাকলে "রুট" → "র"+"ট" হয়ে ২-অক্ষর ফিল্টারে হারিয়ে যেত।
    const found = src.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
    return found.filter((t) => t.length >= 2);
}

function _parseNoteFrontmatter(text) {
    const src = String(text == null ? '' : text);
    if (!src.startsWith('---')) return { meta: {}, body: src };
    const end = src.indexOf('\n---', 3);
    if (end === -1) return { meta: {}, body: src };
    const meta = {};
    for (const line of src.slice(3, end).trim().split('\n')) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line.trim());
        if (!m) continue;
        const v = m[2].trim();
        meta[m[1]] = (v.startsWith('[') && v.endsWith(']'))
            ? v.slice(1, -1).split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
            : v.replace(/^['"]|['"]$/g, '');
    }
    return { meta, body: src.slice(end + 4).trim() };
}

function _slugifyTitle(title) {
    const s = String(title || '').trim().toLowerCase()
        .replace(/[\s_]+/g, '-')
        .replace(/[^\p{L}\p{M}\p{N}-]+/gu, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    return s || ('note-' + Date.now());
}

function _chunkBody(title, file, body) {
    const paras = String(body || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const passages = [];
    for (const p of paras) {
        if (p.length <= MAX_PASSAGE_CHARS) {
            passages.push({ title, file, text: p });
        } else {
            // লম্বা প্যারা: বাক্য-সীমানায় ভেঙে ~৬০০ অক্ষরের খণ্ড বানাও।
            let buf = '';
            for (const sent of p.split(/(?<=[।!?])\s+/)) {
                if ((buf + ' ' + sent).trim().length > MAX_PASSAGE_CHARS && buf) {
                    passages.push({ title, file, text: buf.trim() });
                    buf = sent;
                } else buf = (buf + ' ' + sent).trim();
            }
            if (buf.trim()) passages.push({ title, file, text: buf.trim() });
        }
    }
    if (!passages.length && String(body || '').trim()) {
        passages.push({ title, file, text: String(body).trim().slice(0, MAX_PASSAGE_CHARS) });
    }
    return passages;
}

function listNotes(opts) {
    const dir = resolveNotesDir(opts);
    const out = [];
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return out; }
    for (const file of files) {
        let text = '';
        try { text = fs.readFileSync(path.join(dir, file), 'utf8'); } catch { continue; }
        const { meta, body } = _parseNoteFrontmatter(text);
        const title = typeof meta.title === 'string' && meta.title.trim()
            ? meta.title.trim()
            : file.replace(/\.md$/, '');
        out.push({
            title,
            file,
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            chars: body.length,
            updatedAt: (() => { try { return fs.statSync(path.join(dir, file)).mtimeMs; } catch { return 0; } })()
        });
    }
    return out;
}

function readNote(file, opts) {
    const safe = String(file || '').replace(/[/\\]/g, '');
    if (!safe.endsWith('.md') || safe.includes('..')) return null;
    let text = '';
    try { text = fs.readFileSync(path.join(resolveNotesDir(opts), safe), 'utf8'); } catch { return null; }
    const { meta, body } = _parseNoteFrontmatter(text);
    return {
        title: (typeof meta.title === 'string' && meta.title.trim()) ? meta.title.trim() : safe.replace(/\.md$/, ''),
        tags: Array.isArray(meta.tags) ? meta.tags : [],
        body,
        file: safe
    };
}

function addNote(input, opts) {
    const title = String((input && input.title) || '').trim();
    const body = String((input && input.body) || '').trim();
    if (!title || !body) return null;
    const dir = resolveNotesDir(opts);
    fs.mkdirSync(dir, { recursive: true });
    let slug = _slugifyTitle(title);
    let file = slug + '.md';
    let n = 2;
    while (fs.existsSync(path.join(dir, file))) file = slug + '-' + (n++) + '.md';
    const tags = Array.isArray(input.tags) ? input.tags : [];
    const text = '---\ntitle: ' + title.replace(/\n/g, ' ') + '\ntags: [' + tags.join(', ') + ']\n---\n\n' + body + '\n';
    // tmp+rename — আধা-লেখা নোট ফাইল কখনো রেখে যাওয়া নয়।
    const tmp = path.join(dir, '.' + file + '.tmp-' + process.pid);
    try {
        fs.writeFileSync(tmp, text, 'utf8');
        fs.renameSync(tmp, path.join(dir, file));
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
        return null;
    }
    return { title, file };
}

// --- BM25 ইনডেক্স ------------------------------------------------------------
function buildIndex(opts) {
    const notes = listNotes(opts);
    const docs = [];
    for (const n of notes) {
        const full = readNote(n.file, opts);
        if (!full) continue;
        for (const p of _chunkBody(full.title, full.file, full.body)) {
            const tokens = tokenize(p.title + ' ' + p.text);
            const tf = new Map();
            for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
            docs.push({ title: p.title, file: p.file, text: p.text, tokens, tf, len: tokens.length });
        }
    }
    const df = new Map();
    for (const d of docs) {
        for (const t of new Set(d.tokens)) df.set(t, (df.get(t) || 0) + 1);
    }
    const avgLen = docs.length ? docs.reduce((a, d) => a + d.len, 0) / docs.length : 1;
    return { docs, df, avgLen, n: docs.length };
}

function bm25Score(queryTokens, doc, index) {
    let score = 0;
    for (const q of new Set(queryTokens)) {
        const df = index.df.get(q) || 0;
        if (!df) continue;
        const idf = Math.log(1 + ((index.n - df + 0.5) / (df + 0.5)));
        const tf = doc.tf.get(q) || 0;
        if (!tf) continue;
        score += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (doc.len / index.avgLen))));
    }
    // শিরোনামে মিল থাকলে ছোট বোনাস — নোটের নামেই উত্তর থাকলে সেটাই আগে আসে।
    const titleTokens = new Set(tokenize(doc.title));
    let titleHits = 0;
    for (const q of new Set(queryTokens)) if (titleTokens.has(q)) titleHits++;
    return score + titleHits * 0.5;
}

function searchNotes(query, opts) {
    const qTokens = tokenize(query);
    if (!qTokens.length) return [];
    const limit = Math.max(1, Math.min(Number((opts && opts.limit) || 3), 10));
    const index = buildIndex(opts);
    const scored = [];
    for (const doc of index.docs) {
        const score = bm25Score(qTokens, doc, index);
        if (score > 0) scored.push({ title: doc.title, file: doc.file, text: doc.text, score: Math.round(score * 100) / 100 });
    }
    scored.sort((a, b) => b.score - a.score);
    // একই নোটের একাধিক প্যাসেজ এলে সেরা ১টাই রাখো (বৈচিত্র্য বাড়ে)।
    const seen = new Set();
    const out = [];
    for (const s of scored) {
        if (seen.has(s.file)) continue;
        seen.add(s.file);
        out.push(s);
        if (out.length >= limit) break;
    }
    return out;
}

module.exports = {
    NOTES_DIR_NAME,
    MAX_PASSAGE_CHARS,
    resolveDataDir,
    resolveNotesDir,
    tokenize,
    listNotes,
    readNote,
    addNote,
    buildIndex,
    bm25Score,
    searchNotes
};
