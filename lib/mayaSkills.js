'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — Skills লোডার।
 *
 * ধারণার উৎস: nanobot `agent/skills.py` — Markdown + frontmatter স্কিল,
 * চাহিদা-অনুযায়ী (lazy) লোড। Python কোড কিছুই নেওয়া হয়নি — লোডারটি
 * Maya-র জন্য নতুন করে CJS-এ লেখা; SKILL.md ফাইলগুলোও নতুন বাংলা কনটেন্ট।
 *
 * চুক্তি:
 *  - স্কিল ফাইল: `<skillsDir>/<name>.md`, শুরুতে `---` frontmatter:
 *      name: <kebab-case নাম>
 *      description: <এক লাইনে বাংলায় কী করে>
 *      tags: [ট্যাগ১, ট্যাগ২]            (ঐচ্ছিক)
 *      requires: [ENV_VAR১, ...]        (ঐচ্ছিক — env-এ থাকতে হবে)
 *    তারপর খালি লাইন + Markdown বডি (আসল নির্দেশনা, স্টাব নয়)।
 *  - listSkills() শুধু frontmatter পড়ে (বডি AI-প্রসঙ্গে যায় না);
 *    loadSkill(name) বডিসহ পুরো স্কিল দেয় — lazy-load।
 *  - activateSkill(chatId, name) চ্যাট-ভিত্তিক সক্রিয় স্কিল সংরক্ষণ করে;
 *    AI-প্রসঙ্গে ইনজেকশন wiring-এর কাজ (M6-WIRING.md দেখো)।
 *  - dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 *    সব state লেখা lib/mayaAtomicStore.js দিয়ে (envelope)।
 */

const fs = require('fs');
const path = require('path');
const { atomicWriteJson, readJson } = require('./mayaAtomicStore');

const SKILLS_DIR_NAME = 'skills';
const ACTIVE_SKILLS_FILE = 'active-skills.json';

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function resolveSkillsDir(opts) {
    if (opts && typeof opts.skillsDir === 'string' && opts.skillsDir) return opts.skillsDir;
    return path.join(resolveDataDir(opts), SKILLS_DIR_NAME);
}

function sanitizeSkillName(name) {
    const s = String(name || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(s)) return null;
    return s;
}

function _unwrapState(parsed, fallback) {
    if (parsed && typeof parsed === 'object' && parsed.payload !== undefined && parsed.version !== undefined) {
        return parsed.payload;
    }
    if (parsed && typeof parsed === 'object') return parsed;
    return fallback;
}

function _readState(filePath, fallback) {
    return _unwrapState(readJson(filePath, null), fallback);
}

function _writeState(filePath, data) {
    return atomicWriteJson(filePath, data, { envelope: true });
}

// --- frontmatter পার্স (ছোট, নির্ভরতাহীন YAML-সাবসেট) -----------------------
function _parseFrontmatterValue(raw) {
    const v = String(raw).trim();
    if (v.startsWith('[') && v.endsWith(']')) {
        return v.slice(1, -1).split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    }
    return v.replace(/^['"]|['"]$/g, '');
}

function parseSkillFile(text) {
    const src = String(text == null ? '' : text);
    if (!src.startsWith('---')) return null;
    const end = src.indexOf('\n---', 3);
    if (end === -1) return null;
    const fmBlock = src.slice(3, end).trim();
    const body = src.slice(end + 4).trim();
    const meta = {};
    for (const line of fmBlock.split('\n')) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line.trim());
        if (!m) continue;
        meta[m[1]] = _parseFrontmatterValue(m[2]);
    }
    const name = sanitizeSkillName(meta.name);
    if (!name || typeof meta.description !== 'string' || !meta.description.trim()) return null;
    return {
        meta: {
            name,
            description: meta.description.trim(),
            tags: Array.isArray(meta.tags) ? meta.tags : [],
            requires: Array.isArray(meta.requires) ? meta.requires : []
        },
        body
    };
}

// --- লোডার ------------------------------------------------------------------
function listSkills(opts) {
    const dir = resolveSkillsDir(opts);
    const out = { skills: [], errors: [] };
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { return out; }
    for (const file of files) {
        let text = '';
        try { text = fs.readFileSync(path.join(dir, file), 'utf8'); } catch (err) {
            out.errors.push({ file, reason: 'পড়া যায়নি: ' + (err && err.message ? err.message : String(err)) });
            continue;
        }
        const parsed = parseSkillFile(text);
        if (!parsed) {
            out.errors.push({ file, reason: 'frontmatter (name/description) ঠিক নেই' });
            continue;
        }
        out.skills.push({
            name: parsed.meta.name,
            description: parsed.meta.description,
            tags: parsed.meta.tags,
            requires: parsed.meta.requires,
            file
        });
    }
    return out;
}

function loadSkill(name, opts) {
    const clean = sanitizeSkillName(name);
    if (!clean) return null;
    const file = path.join(resolveSkillsDir(opts), clean + '.md');
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    return parseSkillFile(text);
}

function isSkillAvailable(skill, opts) {
    const env = (opts && opts.env) || process.env;
    const requires = (skill && (skill.requires || (skill.meta && skill.meta.requires))) || [];
    for (const key of requires) {
        if (!env || !env[key]) return false;
    }
    return true;
}

// --- চ্যাট-ভিত্তিক সক্রিয় স্কিল (state) --------------------------------------
function _activeFile(opts) {
    return path.join(resolveDataDir(opts), ACTIVE_SKILLS_FILE);
}

function getActiveSkill(chatId, opts) {
    const state = _readState(_activeFile(opts), { active: {} });
    const entry = state && state.active ? state.active[String(chatId || '')] : null;
    return entry ? { skill: entry.skill, activatedAt: entry.activatedAt } : null;
}

function activateSkill(chatId, skillName, opts) {
    const clean = sanitizeSkillName(skillName);
    if (!clean || !chatId) return false;
    if (!loadSkill(clean, opts)) return false;
    const file = _activeFile(opts);
    const state = _readState(file, { active: {} });
    if (!state.active) state.active = {};
    state.active[String(chatId)] = { skill: clean, activatedAt: Date.now() };
    return _writeState(file, state);
}

function deactivateSkill(chatId, opts) {
    const file = _activeFile(opts);
    const state = _readState(file, { active: {} });
    if (!state.active || !state.active[String(chatId || '')]) return false;
    delete state.active[String(chatId)];
    return _writeState(file, state);
}

module.exports = {
    SKILLS_DIR_NAME,
    ACTIVE_SKILLS_FILE,
    resolveDataDir,
    resolveSkillsDir,
    sanitizeSkillName,
    parseSkillFile,
    listSkills,
    loadSkill,
    isSkillAvailable,
    getActiveSkill,
    activateSkill,
    deactivateSkill
};
