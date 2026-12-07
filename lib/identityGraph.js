'use strict';
/**
 * Maya Final Directive §2 — Unified Identity Graph (N-2).
 *
 * ব্যক্তি-ভিত্তিক UID স্কিম (plan Q5-a): ROOT-000 = অটুট রুট (ফ্রোজেন
 * ফোন/LID), USR-001… = অন্য ব্যক্তি (এক ব্যক্তির সব ফোন/LID/tenant এক
 * UID; ক্রমিক, reuse নেই)। ডিস্কে একটাই গ্লোবাল ফাইল
 * data/identity_graph.json — লেখা শুধু lib/mayaAtomicStore দিয়ে
 * (envelope ON + fsync + .bak; tenant-ফাইলের envelope:false প্যাটার্ন
 * এখানে নিষিদ্ধ)।
 *
 * CUTOVER MECHANISM READY (D2-5): গ্রাফ primary-তে নেওয়ার প্রক্রিয়া
 * lib/graphCutover.js-এ আছে (audited Tier-0-only ফ্লিপ) — কিন্তু
 * ডিফল্ট এখনো shadow; ফ্লিপ শুধু Prime-এর live-ট্র্যাফিক অনুমোদনে
 * (সকালের সিদ্ধান্ত)। এই মডিউলে setMode('primary') ডাকার একমাত্র
 * অনুমোদিত caller lib/graphCutover.js (S25 tripwire এটিই পিন করে)।
 * migrate (lid_map / dynamic_owners / approved-pending / env-LIDs);
 * session-এন্ট্রি boot-এ থাকে না — D2-2-এর wiring সেশন-কানেক্টে দেয়।
 * D2-1-এ কোনো boot-ট্রিগার নেই (first-use seeding; D2-2-এর shadow
 * wiring প্রথম caller হবে) — যাতে টেস্ট-চলায় repo-তে ফাইল না লেখা হয়।
 *
 * সুরক্ষা-নিয়ম:
 *  - Conflict-প্রত্যাখ্যান (fail-closed): এক alias এক UID-এই বাঁধা;
 *    অন্য UID-এ বাঁধতে গেলে প্রত্যাখ্যান, overwrite নয়।
 *  - ROOT-000-এ passive-learn নিষেধ (Q4): 'learned' confidence-এর
 *    alias ROOT-000-এ যোগ হয় না — শেখা root-LID pending-কিউতে যায়
 *    (lib/superOwnerLock.js), অনুমোদনে তবেই verified হিসেবে আসে।
 *  - 'learned' alias (lid_map/group-metadata থেকে) owner-কমান্ডে
 *    ব্যবহৃত হবে না যতক্ষণ না দ্বিতীয় উৎস নিশ্চিত করে (R-3) — resolve
 *    confidence ফেরত দেয়, সিদ্ধান্ত caller-এর।
 *  - Corrupt ফাইল → .bak fallback (mayaAtomicStore.readJson); দুটোই
 *    corrupt হলে ROOT-000-সহ fresh seed + warn (root কখনো হারায় না —
 *    ফ্রোজেন ধ্রুবক, ডেটা নয়; purge/quarantine কখনো নয়)।
 *  - resolveUid pure mapping — blocked-চেক করে না (permission-পথ
 *    আলাদাভাবে করে; গ্রাফ পরিচয়-মানচিত্র, অথরিটি নয়)।
 *
 * কোনো WhatsApp send নেই; কোনো সিক্রেট নেই। শুধু fs/path +
 * superOwnerLock (frozen root) + mayaAtomicStore require।
 */
const fs = require('fs');
const path = require('path');

const superOwnerLock = (() => { try { return require('./superOwnerLock'); } catch { return null; } })();
const mayaAtomicStore = (() => { try { return require('./mayaAtomicStore'); } catch { return null; } })();

const GRAPH_FILE = 'identity_graph.json';
const SCHEMA_VERSION = 1;
const ROOT_UID = 'ROOT-000';
const MAX_PERSONS = 500;
const MAX_ALIASES_PER_PERSON = 12;

const FROZEN_ROOT = (() => {
    try {
        if (superOwnerLock && typeof superOwnerLock.getFrozenRoot === 'function') {
            return superOwnerLock.getFrozenRoot();
        }
    } catch {}
    return { phone: '8801869332798', lid: '214401160331317@lid' };
})();

let DATA_DIR = path.join(__dirname, '..', 'data');
let state = null;
let aliasToUid = new Map();
let stateLoadedFrom = '';
let loadWarnings = [];
let lastSeedReport = null;

function ownerLidsFromEnv() {
    const raw = String(process.env.EXTRA_OWNER_LIDS || '');
    if (!raw) return [];
    return raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
}

function getLastSeedReport() {
    return lastSeedReport ? JSON.parse(JSON.stringify(lastSeedReport)) : null;
}

function getGraphFile() {
    return path.join(DATA_DIR, GRAPH_FILE);
}

function normalizePhoneSimple(raw = '') {
    // Strict digits-only (কোনো BD guess নয় — caller normalized মান দেয়;
    // isOwner/main আগেই normalize করে)।
    const s = String(raw || '').trim().toLowerCase();
    if (!s || s.endsWith('@g.us') || s.includes('@lid') || s === 'status@broadcast') return '';
    const digits = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function normalizeLidSimple(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function aliasKeyFor(identity = '') {
    const lid = normalizeLidSimple(identity);
    if (lid) return `lid:${lid}`;
    const phone = normalizePhoneSimple(identity);
    if (phone) return `phone:${phone}`;
    return '';
}

function nowIso() {
    return new Date().toISOString();
}

function emptyState() {
    return {
        schemaVersion: SCHEMA_VERSION,
        mode: 'shadow',
        nextUsr: 1,
        persons: {},
        createdAt: nowIso(),
        updatedAt: nowIso()
    };
}

function rootPerson() {
    const at = nowIso();
    return {
        uid: ROOT_UID,
        kind: 'root',
        roles: ['root'],
        displayName: 'Prime Monir',
        aliases: {
            [`phone:${FROZEN_ROOT.phone}`]: { confidence: 'verified', source: 'seed-frozen', firstSeenAt: at },
            [`lid:${FROZEN_ROOT.lid}`]: { confidence: 'verified', source: 'seed-frozen', firstSeenAt: at }
        },
        createdAt: at,
        updatedAt: at
    };
}

function rebuildIndex() {
    aliasToUid = new Map();
    for (const person of Object.values(state.persons)) {
        for (const key of Object.keys(person.aliases || {})) {
            aliasToUid.set(key, person.uid);
        }
    }
}

function unwrapGraphData(parsed) {
    if (!parsed || typeof parsed !== 'object') return null;
    // Envelope (mayaAtomicStore, envelope:true): { version, updatedAt, payload }।
    if (parsed.payload && typeof parsed.payload === 'object') return parsed.payload;
    // Raw graph (envelope ছাড়া লেখা পুরোনো/হাতে-লেখা ফাইল) — সহনশীলতা।
    if (parsed.persons && typeof parsed.persons === 'object') return parsed;
    return null;
}

function loadGraph() {
    loadWarnings = [];
    let raw = null;
    let from = '';
    try {
        if (mayaAtomicStore && typeof mayaAtomicStore.readJson === 'function') {
            raw = mayaAtomicStore.readJson(getGraphFile(), null);
            from = raw ? 'file-or-bak' : '';
        } else {
            const text = fs.readFileSync(getGraphFile(), 'utf8');
            raw = JSON.parse(text);
            from = 'file';
        }
    } catch {
        raw = null;
    }
    const data = unwrapGraphData(raw);
    if (!data || data.schemaVersion !== SCHEMA_VERSION || typeof data.persons !== 'object') {
        if (raw) {
            loadWarnings.push('identity_graph.json corrupt/অচেনা সংস্করণ — .bak-ও ব্যর্থ; ROOT-000-সহ fresh seed।');
        } else if (fs.existsSync(getGraphFile()) || fs.existsSync(`${getGraphFile()}.bak`)) {
            // readJson null ফেরত দিয়েছে কিন্তু ফাইল আছে → মূল + .bak
            // দুটোই অপঠনযোগ্য (missing-ফাইল নয়)।
            loadWarnings.push('identity_graph.json অপঠনযোগ্য (মূল + .bak দুটোই ব্যর্থ) — ROOT-000-সহ fresh seed।');
        }
        state = emptyState();
        state.persons[ROOT_UID] = rootPerson();
        stateLoadedFrom = 'seeded';
        rebuildIndex();
        // Fresh/corrupt → seed + migration একবারই চালাও (lid_map /
        // dynamic_owners / approved-pending / env-owner-LIDs; session
        // এন্ট্রি boot-এ থাকে না — D2-2-এর wiring সেশন-কানেক্টে দেয়)।
        lastSeedReport = seedFromSources(collectMigrationSources(), { ownerLids: ownerLidsFromEnv() });
        return state;
    }
    state = data;
    if (!state.persons[ROOT_UID]) {
        state.persons[ROOT_UID] = rootPerson();
        loadWarnings.push('ROOT-000 ফাইলে ছিল না — ফ্রোজেন root দিয়ে আবার বসানো হয়েছে।');
    }
    if (state.mode !== 'shadow' && state.mode !== 'primary') state.mode = 'shadow';
    if (typeof state.nextUsr !== 'number' || state.nextUsr < 1) state.nextUsr = 1;
    stateLoadedFrom = from || 'file';
    rebuildIndex();
    return state;
}

function ensureLoaded() {
    if (!state) loadGraph();
    return state;
}

function saveGraph() {
    ensureLoaded();
    state.updatedAt = nowIso();
    if (mayaAtomicStore && typeof mayaAtomicStore.atomicWriteJson === 'function') {
        return mayaAtomicStore.atomicWriteJson(getGraphFile(), state, { envelope: true });
    }
    // Fallback (mayaAtomicStore অনুপস্থিত — হওয়ার কথা নয়): tmp+rename।
    try {
        fs.mkdirSync(path.dirname(getGraphFile()), { recursive: true });
        const tmp = `${getGraphFile()}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(tmp, getGraphFile());
        return true;
    } catch {
        return false;
    }
}

function getMode() {
    return ensureLoaded().mode;
}

// mode বদল — 'primary' শুধু Prime-এর live-ট্র্যাফিক অনুমোদনে, আর শুধু
// lib/graphCutover.js-এর audited ফাংশন দিয়ে (requestCutover /
// rollbackToShadow); এই ফাংশন সরাসরি আর কোথাও ডাকা হয় না (S25 tripwire)।
function setMode(mode) {
    if (mode !== 'shadow' && mode !== 'primary') return { ok: false, reason: 'invalid-mode' };
    ensureLoaded();
    state.mode = mode;
    saveGraph();
    return { ok: true, mode };
}

function isRootUid(uid = '') {
    return String(uid || '').trim().toUpperCase() === ROOT_UID;
}

function getPerson(uid = '') {
    ensureLoaded();
    const person = state.persons[String(uid || '').trim().toUpperCase()];
    return person ? JSON.parse(JSON.stringify(person)) : null;
}

function getPersonPhones(uid = '') {
    const person = getPerson(uid);
    if (!person) return [];
    return Object.keys(person.aliases || {})
        .filter((k) => k.startsWith('phone:'))
        .map((k) => k.slice('phone:'.length));
}

function getPersonLids(uid = '') {
    const person = getPerson(uid);
    if (!person) return [];
    return Object.keys(person.aliases || {})
        .filter((k) => k.startsWith('lid:'))
        .map((k) => k.slice('lid:'.length));
}

// Pure mapping: identity → { uid, confidence, via } বা null।
function resolveUid(identity = '') {
    ensureLoaded();
    const key = aliasKeyFor(identity);
    if (!key) return null;
    const uid = aliasToUid.get(key);
    if (!uid) return null;
    const person = state.persons[uid];
    const alias = person?.aliases?.[key];
    if (!alias) return null;
    return { uid, confidence: alias.confidence, via: key, source: alias.source || '' };
}

// Message থেকে candidate-পরিচয় তুলে resolve — index-only (sock-নেটওয়ার্ক
// রেজোলিউশন নেই; সেটা D2-2-এর requireOwner-পুনঃচেষ্টার কাজ)।
function resolveUidForMessage(message = null, sock = null) {
    ensureLoaded();
    const key = message?.key || {};
    const isGroup = String(key.remoteJid || '').endsWith('@g.us');
    const candidates = [];
    const add = (v) => {
        const s = String(v || '').trim();
        if (s && !candidates.includes(s)) candidates.push(s);
    };
    if (key.fromMe && sock) {
        add(sock.user?.id);
        add(sock.user?.lid);
        add(sock.authState?.creds?.me?.id);
        add(sock.authState?.creds?.me?.lid);
    }
    if (isGroup) {
        add(key.participant);
        add(key.participantAlt);
        add(message?.participant);
        add(message?.participantAlt);
        add(key.senderPn);
        add(message?.senderPn);
    } else {
        add(key.remoteJid);
        add(key.remoteJidAlt);
        add(key.senderPn);
        add(message?.senderPn);
        add(key.participant);
        add(key.participantAlt);
    }
    for (const c of candidates) {
        const hit = resolveUid(c);
        if (hit) return { ...hit, matchedIdentity: c };
    }
    return null;
}

function allocUid() {
    ensureLoaded();
    const uid = `USR-${String(state.nextUsr).padStart(3, '0')}`;
    state.nextUsr += 1;
    return uid;
}

function createPerson({ phones = [], lids = [], displayName = '', roles = [], source = 'create', confidence = 'verified' } = {}) {
    ensureLoaded();
    if (Object.keys(state.persons).length >= MAX_PERSONS) {
        return { ok: false, reason: 'person-cap' };
    }
    const keys = [];
    for (const p of phones) {
        const k = aliasKeyFor(p);
        if (k) keys.push(k);
    }
    for (const l of lids) {
        const k = aliasKeyFor(l);
        if (k) keys.push(k);
    }
    if (!keys.length) return { ok: false, reason: 'no-alias' };
    for (const k of keys) {
        const bound = aliasToUid.get(k);
        if (bound) return { ok: false, reason: 'conflict', alias: k, boundTo: bound };
    }
    const uid = allocUid();
    const at = nowIso();
    const conf = confidence === 'learned' ? 'learned' : 'verified';
    const aliases = {};
    for (const k of keys) {
        aliases[k] = { confidence: conf, source: String(source).slice(0, 40), firstSeenAt: at };
    }
    state.persons[uid] = {
        uid,
        kind: 'person',
        roles: [...new Set(roles.map((r) => String(r).slice(0, 20)))],
        displayName: String(displayName || '').slice(0, 40),
        aliases,
        createdAt: at,
        updatedAt: at
    };
    rebuildIndex();
    if (!saveGraph()) return { ok: false, reason: 'write-failed', uid };
    return { ok: true, uid, person: getPerson(uid) };
}

// Alias শেখাও — conflict হলে প্রত্যাখ্যান (overwrite নয়); ROOT-000-এ
// 'learned' confidence নিষেধ (Q4)।
function learnAlias(uid = '', identity = '', { source = '', confidence = 'learned' } = {}) {
    ensureLoaded();
    const targetUid = String(uid || '').trim().toUpperCase();
    const person = state.persons[targetUid];
    if (!person) return { ok: false, reason: 'unknown-uid' };
    const key = aliasKeyFor(identity);
    if (!key) return { ok: false, reason: 'invalid-alias' };
    const conf = confidence === 'verified' ? 'verified' : 'learned';
    if (targetUid === ROOT_UID && conf !== 'verified') {
        return { ok: false, reason: 'root-no-passive-learn' };
    }
    const bound = aliasToUid.get(key);
    if (bound && bound !== targetUid) {
        return { ok: false, reason: 'conflict', boundTo: bound };
    }
    const existing = person.aliases[key];
    if (existing) {
        if (existing.confidence === 'learned' && conf === 'verified') {
            existing.confidence = 'verified';
            existing.source = String(source || existing.source || '').slice(0, 40);
            person.updatedAt = nowIso();
            saveGraph();
            return { ok: true, reason: 'upgraded', uid: targetUid };
        }
        return { ok: true, reason: 'exists', uid: targetUid };
    }
    if (Object.keys(person.aliases).length >= MAX_ALIASES_PER_PERSON) {
        return { ok: false, reason: 'alias-cap' };
    }
    person.aliases[key] = { confidence: conf, source: String(source || '').slice(0, 40), firstSeenAt: nowIso() };
    person.updatedAt = nowIso();
    rebuildIndex();
    if (!saveGraph()) return { ok: false, reason: 'write-failed' };
    return { ok: true, reason: 'learned', uid: targetUid };
}

function revokeAlias(uid = '', identity = '') {
    ensureLoaded();
    const targetUid = String(uid || '').trim().toUpperCase();
    const person = state.persons[targetUid];
    if (!person) return { ok: false, reason: 'unknown-uid' };
    const key = aliasKeyFor(identity);
    if (!key) return { ok: false, reason: 'invalid-alias' };
    // ফ্রোজেন seed-alias (root ফোন/LID) কখনো revoke নয় — ROOT-000-এর
    // ন্যূনতম পরিচয় অটুট থাকে।
    if (targetUid === ROOT_UID &&
        (key === `phone:${FROZEN_ROOT.phone}` || key === `lid:${FROZEN_ROOT.lid}`)) {
        return { ok: false, reason: 'root-seed-alias' };
    }
    if (!person.aliases[key]) return { ok: false, reason: 'not-found' };
    delete person.aliases[key];
    person.updatedAt = nowIso();
    rebuildIndex();
    if (!saveGraph()) return { ok: false, reason: 'write-failed' };
    return { ok: true, reason: 'revoked', uid: targetUid };
}

function getStats() {
    ensureLoaded();
    let aliases = 0;
    for (const p of Object.values(state.persons)) aliases += Object.keys(p.aliases || {}).length;
    return {
        mode: state.mode,
        persons: Object.keys(state.persons).length,
        aliases,
        rootAliases: Object.keys(state.persons[ROOT_UID]?.aliases || {}).length,
        nextUsr: state.nextUsr,
        loadedFrom: stateLoadedFrom,
        warnings: [...loadWarnings]
    };
}

// ---------- Seed / migration (shadow) ----------

function readJsonTolerant(filePath) {
    try {
        const text = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(text);
    } catch {
        return null;
    }
}

// Migration-উৎস পড়ো (missing ফাইল = খালি উৎস, কখনো throw নয়)।
function collectMigrationSources(dataDir = DATA_DIR) {
    const dir = String(dataDir || DATA_DIR);
    const lidMapRaw = readJsonTolerant(path.join(dir, 'lid_map.json'));
    const lidMap = (lidMapRaw && typeof lidMapRaw === 'object' && !Array.isArray(lidMapRaw)) ? lidMapRaw : {};
    const dynRaw = readJsonTolerant(path.join(dir, 'dynamic_owners.json'));
    const dynamicOwners = (dynRaw?.owners && typeof dynRaw.owners === 'object') ? dynRaw.owners : {};
    let pending = [];
    try {
        const pendingRaw = readJsonTolerant(path.join(dir, 'pending_root_lids.json'));
        if (Array.isArray(pendingRaw)) pending = pendingRaw;
    } catch {}
    return { lidMap, dynamicOwners, pending };
}

// Seed/migration: ROOT-000 seed + উৎস-ইমপোর্ট। root-সংশ্লিষ্ট শেখা জোড়া
// কখনো auto-verify নয় — approved pending-এন্ট্রি ছাড়া root-alias
// বাড়ে না; lid_map-এর root-জোড়া pending-কিউতে ফেরত যায় (caller-এর
// queueLearnedRootLid দিয়ে — এখানে শুধু রিপোর্টে গোনা হয়)।
function seedFromSources(sources = {}, { ownerLids = [], sessionEntries = [] } = {}) {
    ensureLoaded();
    const report = {
        created: 0, merged: 0, skippedConflicts: 0, skippedPending: 0,
        rootAliasesAdded: 0, rootPairsQueued: 0, warnings: []
    };
    const isRootPhone = (p) => normalizePhoneSimple(p) === FROZEN_ROOT.phone;
    const isRootLid = (l) => normalizeLidSimple(l) === FROZEN_ROOT.lid;

    // 1) ROOT-000: settings ownerLids (trusted, env-কনফিগ) + APPROVED pending।
    for (const rawLid of ownerLids) {
        const key = aliasKeyFor(rawLid);
        if (!key || key === `lid:${FROZEN_ROOT.lid}`) continue;
        const r = learnAlias(ROOT_UID, rawLid, { source: 'seed-settings', confidence: 'verified' });
        if (r.ok && r.reason === 'learned') report.rootAliasesAdded += 1;
        else if (!r.ok && r.reason === 'conflict') report.skippedConflicts += 1;
    }
    for (const entry of (sources.pending || [])) {
        if (entry?.status !== 'approved') { report.skippedPending += 1; continue; }
        const r = learnAlias(ROOT_UID, entry.lid || '', { source: 'pending-approved', confidence: 'verified' });
        if (r.ok && r.reason === 'learned') report.rootAliasesAdded += 1;
        else if (!r.ok && r.reason === 'conflict') report.skippedConflicts += 1;
    }

    // 2) lid_map { lid: phone } — non-root জোড়া → USR (learned)।
    for (const [rawLid, rawPhone] of Object.entries(sources.lidMap || {})) {
        const lid = normalizeLidSimple(rawLid);
        const phone = normalizePhoneSimple(rawPhone);
        if (!lid || !phone) continue;
        if (isRootPhone(phone) || isRootLid(lid)) { report.rootPairsQueued += 1; continue; }
        const hitPhone = resolveUid(phone);
        const hitLid = resolveUid(lid);
        const target = hitPhone?.uid || hitLid?.uid;
        if (target) {
            const r1 = learnAlias(target, phone, { source: 'migration-lid-map', confidence: 'learned' });
            const r2 = learnAlias(target, lid, { source: 'migration-lid-map', confidence: 'learned' });
            if (r1.ok || r2.ok) report.merged += 1;
            if ((!r1.ok && r1.reason === 'conflict') || (!r2.ok && r2.reason === 'conflict')) report.skippedConflicts += 1;
            continue;
        }
        const created = createPerson({ phones: [phone], lids: [lid], source: 'migration-lid-map', confidence: 'learned' });
        if (created.ok) {
            report.created += 1;
        } else if (created.reason === 'conflict') {
            report.skippedConflicts += 1;
        }
    }

    // 3) dynamic_owners { phone: {phone, lid} } — verified (root-এর grant)।
    for (const entry of Object.values(sources.dynamicOwners || {})) {
        const phone = normalizePhoneSimple(entry?.phone || '');
        const lid = normalizeLidSimple(entry?.lid || '');
        if (!phone && !lid) continue;
        if ((phone && isRootPhone(phone)) || (lid && isRootLid(lid))) continue;
        const hit = (phone && resolveUid(phone)) || (lid && resolveUid(lid));
        if (hit) {
            if (phone) learnAlias(hit.uid, phone, { source: 'migration-dynamic-owners', confidence: 'verified' });
            if (lid) learnAlias(hit.uid, lid, { source: 'migration-dynamic-owners', confidence: 'verified' });
            report.merged += 1;
            continue;
        }
        const created = createPerson({
            phones: phone ? [phone] : [], lids: lid ? [lid] : [],
            roles: ['dynamic'], source: 'migration-dynamic-owners'
        });
        if (created.ok) report.created += 1;
        else if (created.reason === 'conflict') report.skippedConflicts += 1;
    }

    // 4) session entries [{phone, lid}] — verified (pairing-উৎস)।
    for (const entry of sessionEntries) {
        const phone = normalizePhoneSimple(entry?.phone || '');
        const lid = normalizeLidSimple(entry?.lid || '');
        if (!phone && !lid) continue;
        if ((phone && isRootPhone(phone)) || (lid && isRootLid(lid))) continue;
        const hit = (phone && resolveUid(phone)) || (lid && resolveUid(lid));
        if (hit) {
            if (phone) learnAlias(hit.uid, phone, { source: 'migration-session', confidence: 'verified' });
            if (lid) learnAlias(hit.uid, lid, { source: 'migration-session', confidence: 'verified' });
            report.merged += 1;
            continue;
        }
        const created = createPerson({
            phones: phone ? [phone] : [], lids: lid ? [lid] : [],
            roles: ['session'], source: 'migration-session'
        });
        if (created.ok) report.created += 1;
        else if (created.reason === 'conflict') report.skippedConflicts += 1;
    }

    saveGraph();
    return report;
}

// Test-hook: ডেটা-ডির + ইন-মেমরি স্টেট বদলাও (S25 tmpDir-isolation)।
function _setDataDirForTests(dir) {
    DATA_DIR = String(dir || '');
    state = null;
    aliasToUid = new Map();
    stateLoadedFrom = '';
    loadWarnings = [];
}

function _resetForTests() {
    DATA_DIR = path.join(__dirname, '..', 'data');
    state = null;
    aliasToUid = new Map();
    stateLoadedFrom = '';
    loadWarnings = [];
}

module.exports = {
    ROOT_UID,
    SCHEMA_VERSION,
    getGraphFile,
    loadGraph,
    saveGraph,
    getMode,
    setMode,
    isRootUid,
    getPerson,
    getPersonPhones,
    getPersonLids,
    resolveUid,
    resolveUidForMessage,
    createPerson,
    learnAlias,
    revokeAlias,
    getStats,
    collectMigrationSources,
    seedFromSources,
    getLastSeedReport,
    _setDataDirForTests,
    _resetForTests
};
