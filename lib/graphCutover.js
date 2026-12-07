'use strict';
/**
 * Maya Final Directive §2 — Graph cutover mechanism (D2-5, N-2 wiring).
 *
 * কাজ: গ্রাফকে shadow থেকে primary-তে নেওয়ার *প্রক্রিয়া* (mechanism) —
 * ফ্লিপ নয়। ডিফল্ট shadow-ই থাকে; primary শুধু Prime-এর live-ট্র্যাফিক
 * অনুমোদনে, এই মডিউলেরই audited ফাংশন দিয়ে (D2-5-এ কেউ ডাকে না)।
 *
 * ফ্লিপ (requestCutover / rollbackToShadow):
 *  - শুধু Tier-0 (byUid === 'ROOT-000') + লিখিত কারণ (৩–২০০ অক্ষর)।
 *  - কারণ ছাড়া / Tier-0 ছাড়া / ইতিমধ্যে সেই মোডে → প্রত্যাখ্যান।
 *  - প্রতিটি ফ্লিপ data/graph_cutover_audit.json-এ লেখা হয় (cap 50,
 *    FIFO; atomicWriteJson envelope:true) — audit-লেখা ব্যর্থ হলে
 *    ফ্লিপ হয় না (fail-closed: অনিরীক্ষিত ফ্লিপ নয়)।
 *  - এই ফাইলই repo-তে setMode('primary') ডাকার একমাত্র অনুমোদিত
 *    জায়গা (S25 tripwire এটিই পিন করে; বাকি সব ফাইল নিষিদ্ধ)।
 *
 * সিদ্ধান্ত-নিয়ম (primary-মোডে, wrapper-গুলো ব্যবহার করে):
 *  - গ্রাফ পরিচয়-মানচিত্র, অথরিটি নয় (D2-1-এর নিয়ম বহাল): গ্রাফ
 *    শুধু verified পরিচয় দেয়; permission-বিট live-তালিকাতেই থাকে।
 *  - graphAnswer === null → live-ফলব্যাক (পুরোনো lid_map/
 *    ownerIdentity পড়া বহাল — D2-5-র শর্ত)। true/false শুধু তখনই,
 *    যখন গ্রাফ নিশ্চিতভাবে জানে (verified)।
 *  - super-চেক: verified ROOT-000 → true; বাকি সব → null (live-ই
 *    super-সেটের অথরিটি — settings.superOwnerNumbers গ্রাফে seed হয়
 *    না; গ্রাফ কখনো super-deny করে না)।
 *  - tier/authorized: verified ROOT-000 → root/true; verified USR-র
 *    dynamic/session ভূমিকা → সেই tier/true; verified কিন্তু ভূমিকা
 *    নেই (sudo/admin live-এ) → null → live।
 *  - blocked: গ্রাফ blocked জানে না — wrapper-গুলো primary-শাখায়
 *    আগেই live-এর blocked-চেক চালায় (fail-closed); settings-এর
 *    super-চেকে root কখনো blocked নয় (isBlockedIdentity root-কে
 *    false দেয়, D1-1), তাই সেখানে আলাদা চেক লাগে না।
 *
 * টেলিমেট্রি: primaryAnswers / liveFallbacks / blockedDenials /
 * flips — shadow-চেকের পাশাপাশি cutover-সিদ্ধান্তের উপাত্ত।
 * কখনো throw করে না; কোনো WhatsApp send নেই; কোনো সিক্রেট নেই।
 */
const fs = require('fs');
const path = require('path');

const identityGraph = (() => { try { return require('./identityGraph'); } catch { return null; } })();
const mayaAtomicStore = (() => { try { return require('./mayaAtomicStore'); } catch { return null; } })();

const AUDIT_FILE = 'graph_cutover_audit.json';
const ROOT_UID = 'ROOT-000';
const FROZEN_ROOT_PHONE = '8801869332798';
const MAX_AUDIT_ENTRIES = 50;

let DATA_DIR = path.join(__dirname, '..', 'data');

const cutoverStats = { primaryAnswers: 0, liveFallbacks: 0, blockedDenials: 0, flips: 0 };

// ---------- audit store ----------

function getAuditFile() {
    return path.join(DATA_DIR, AUDIT_FILE);
}

function readAuditEntries() {
    try {
        let raw = null;
        if (mayaAtomicStore && typeof mayaAtomicStore.readJson === 'function') {
            raw = mayaAtomicStore.readJson(getAuditFile(), null);
        } else {
            try { raw = JSON.parse(fs.readFileSync(getAuditFile(), 'utf8')); } catch { raw = null; }
        }
        const data = (raw && raw.payload && typeof raw.payload === 'object') ? raw.payload : raw;
        return Array.isArray(data?.entries) ? data.entries : [];
    } catch {
        return [];
    }
}

function writeAuditEntries(entries) {
    const data = { version: 1, updatedAt: new Date().toISOString(), entries };
    try {
        if (mayaAtomicStore && typeof mayaAtomicStore.atomicWriteJson === 'function') {
            return mayaAtomicStore.atomicWriteJson(getAuditFile(), data, { envelope: true });
        }
        fs.mkdirSync(path.dirname(getAuditFile()), { recursive: true });
        const tmp = `${getAuditFile()}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, getAuditFile());
        return true;
    } catch {
        return false;
    }
}

// ---------- mode + flip ----------

function isGraphPrimary() {
    try { return identityGraph?.getMode?.() === 'primary'; } catch { return false; }
}

function getMode() {
    try { return identityGraph?.getMode?.() || 'shadow'; } catch { return 'shadow'; }
}

function getCutoverState() {
    return { mode: getMode(), entries: readAuditEntries() };
}

function cleanReason(reason) {
    const r = String(reason || '').trim();
    return (r.length >= 3 && r.length <= 200) ? r : '';
}

function recordFlip(mode, byUid, reason) {
    const entries = readAuditEntries();
    entries.push({ at: new Date().toISOString(), mode, by: byUid, reason });
    while (entries.length > MAX_AUDIT_ENTRIES) entries.shift();
    return writeAuditEntries(entries);
}

// Tier-0 + কারণ + audit — তিনটিই না থাকলে ফ্লিপ নয়। D2-5-এ কেউ
// ডাকে না; Prime-এর live-ট্র্যাফিক অনুমোদনে (সকালে) ডাকা হবে।
function requestCutover({ byUid = '', reason = '' } = {}) {
    const by = String(byUid || '').trim().toUpperCase();
    if (by !== ROOT_UID) return { ok: false, reason: 'not-tier0' };
    const clean = cleanReason(reason);
    if (!clean) return { ok: false, reason: 'bad-reason' };
    if (isGraphPrimary()) return { ok: false, reason: 'already-primary' };
    if (!recordFlip('primary', by, clean)) return { ok: false, reason: 'audit-write-failed' };
    const res = identityGraph.setMode('primary');
    if (!res?.ok) return { ok: false, reason: 'mode-set-failed' };
    cutoverStats.flips += 1;
    return { ok: true, mode: 'primary' };
}

function rollbackToShadow({ byUid = '', reason = '' } = {}) {
    const by = String(byUid || '').trim().toUpperCase();
    if (by !== ROOT_UID) return { ok: false, reason: 'not-tier0' };
    const clean = cleanReason(reason);
    if (!clean) return { ok: false, reason: 'bad-reason' };
    if (!isGraphPrimary()) return { ok: false, reason: 'already-shadow' };
    if (!recordFlip('shadow', by, clean)) return { ok: false, reason: 'audit-write-failed' };
    const res = identityGraph.setMode('shadow');
    if (!res?.ok) return { ok: false, reason: 'mode-set-failed' };
    cutoverStats.flips += 1;
    return { ok: true, mode: 'shadow' };
}

// ---------- decision helper ----------

// গ্রাফ-উত্তর null হলে live-ফলব্যাক; নইলে গ্রাফ-উত্তরই সিদ্ধান্ত।
function decidePrimary(graphAnswer, liveAnswer) {
    return (graphAnswer === null || graphAnswer === undefined) ? liveAnswer : graphAnswer;
}

// ---------- graph-answer resolvers (never throw) ----------

function resolveVerified(identity = '') {
    try {
        const hit = identityGraph?.resolveUid?.(identity);
        return (hit && hit.confidence === 'verified') ? hit : null;
    } catch {
        return null;
    }
}

function resolveSockHit(sock = null) {
    return resolveVerified(sock?.user?.lid || '')
        || resolveVerified(sock?.user?.id || '')
        || resolveVerified(sock?.authState?.creds?.me?.lid || '')
        || resolveVerified(sock?.authState?.creds?.me?.id || '');
}

function firstVerifiedPhone(uid = '') {
    try {
        const phones = identityGraph?.getPersonPhones?.(uid) || [];
        return phones[0] || '';
    } catch {
        return '';
    }
}

function getPersonRoles(uid = '') {
    try {
        const person = identityGraph?.getPerson?.(uid) || null;
        return Array.isArray(person?.roles) ? person.roles : [];
    } catch {
        return [];
    }
}

// settings.isSuperOwnerJid-এর গ্রাফ-উত্তর: ROOT-000 → true; বাকি → null।
function graphSuperOwnerAnswer(jid = '', lid = '') {
    try {
        const hit = resolveVerified(jid) || resolveVerified(lid);
        if (!hit) return null;
        return hit.uid === ROOT_UID ? true : null;
    } catch {
        return null;
    }
}

// main.isSessionOwnerIdentity-এর গ্রাফ-উত্তর: দুই UID verified হলে
// সমতা-বুলিয়ান; নইলে null।
function graphSessionOwnerAnswer(senderId = '', message = null, sock = null) {
    try {
        let senderHit = null;
        try {
            const h = identityGraph?.resolveUidForMessage?.(message, sock);
            if (h && h.confidence === 'verified') senderHit = h;
        } catch {}
        if (!senderHit) senderHit = resolveVerified(senderId);
        const sockHit = resolveSockHit(sock);
        if (!senderHit || !sockHit) return null;
        return senderHit.uid === sockHit.uid;
    } catch {
        return null;
    }
}

function sameIdentity(a = '', b = '') {
    const na = String(a || '').trim().toLowerCase();
    const nb = String(b || '').trim().toLowerCase();
    if (!na || !nb) return false;
    const naLid = na.includes('@lid');
    const nbLid = nb.includes('@lid');
    if (naLid !== nbLid) return false;
    const da = na.split('@')[0].split(':')[0].replace(/\D/g, '');
    const db = nb.split('@')[0].split(':')[0].replace(/\D/g, '');
    return Boolean(da && db && da === db);
}

// isOwner.resolveSenderOwnerTier-এর গ্রাফ-উত্তর: tier-অবজেক্ট (live-আকৃতি)
// বা null (live-ফলব্যাক — sudo live-এ)।
function graphTierAnswer(senderId = '', sock = null, chatId = null, message = null) {
    try {
        const key = message?.key;
        if (key?.fromMe) {
            // নিজের মেসেজ: sender নিজে হলে sock-পরিচয়ই উত্তর; নইলে
            // নিচের সাধারণ পথে পড়বে (live-এর fromMe-শাখার মতো)।
            const selfIds = [
                sock?.user?.id, sock?.user?.lid,
                sock?.authState?.creds?.me?.id, sock?.authState?.creds?.me?.lid,
                String(key?.remoteJid || '').endsWith('@g.us') ? key?.participant : key?.remoteJid
            ].filter(Boolean);
            const isSelf = !senderId || selfIds.some((id) => sameIdentity(senderId, id));
            if (isSelf) {
                const selfHit = resolveSockHit(sock);
                if (!selfHit) return null;
                const phone = firstVerifiedPhone(selfHit.uid);
                if (selfHit.uid === ROOT_UID) {
                    return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone: phone || FROZEN_ROOT_PHONE };
                }
                return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone: phone || '' };
            }
        }
        let hit = null;
        try {
            const h = identityGraph?.resolveUidForMessage?.(message, sock);
            if (h && h.confidence === 'verified') hit = h;
        } catch {}
        if (!hit) hit = resolveVerified(senderId);
        if (!hit) return null;
        const phone = firstVerifiedPhone(hit.uid);
        if (hit.uid === ROOT_UID) {
            return { isRoot: true, isOwner: true, isSuper: true, isSessionOwner: false, isDynamic: false, isBlocked: false, resolvedPhone: phone || FROZEN_ROOT_PHONE };
        }
        const roles = getPersonRoles(hit.uid);
        if (roles.includes('dynamic')) {
            return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: false, isDynamic: true, isBlocked: false, resolvedPhone: phone || '' };
        }
        if (roles.includes('session')) {
            return { isRoot: false, isOwner: true, isSuper: false, isSessionOwner: true, isDynamic: false, isBlocked: false, resolvedPhone: phone || '' };
        }
        return null;
    } catch {
        return null;
    }
}

// chatbot.isAuthorizedOwner-এর গ্রাফ-উত্তর: true বা null (live-ফলব্যাক —
// sudo/admin live-এ; group-adminও live-এ)।
function graphAuthorizedOwnerAnswer(sock, chatId, message, { allowGroupAdmin = false } = {}) {
    try {
        if (!message) return null;
        const key = message.key || {};
        if (key.fromMe) {
            const selfHit = resolveSockHit(sock);
            return selfHit ? true : null;
        }
        let hit = null;
        try {
            const h = identityGraph?.resolveUidForMessage?.(message, sock);
            if (h && h.confidence === 'verified') hit = h;
        } catch {}
        if (!hit) {
            const senderId = key.participant || key.remoteJid || chatId || '';
            hit = resolveVerified(senderId);
        }
        if (!hit) return null;
        if (hit.uid === ROOT_UID) return true;
        const roles = getPersonRoles(hit.uid);
        if (roles.includes('dynamic') || roles.includes('session')) return true;
        return null;
    } catch {
        return null;
    }
}

// ---------- telemetry ----------

function getCutoverStats() {
    return { ...cutoverStats };
}

function notePrimaryAnswer() {
    cutoverStats.primaryAnswers += 1;
}

function noteLiveFallback() {
    cutoverStats.liveFallbacks += 1;
}

function noteBlockedDenial() {
    cutoverStats.blockedDenials += 1;
}

// ---------- test hooks ----------

function _setDataDirForTests(dir) {
    DATA_DIR = String(dir || '');
}

function _resetDataDirForTests() {
    DATA_DIR = path.join(__dirname, '..', 'data');
}

function _resetCutoverStatsForTests() {
    for (const k of Object.keys(cutoverStats)) cutoverStats[k] = 0;
}

module.exports = {
    AUDIT_FILE,
    MAX_AUDIT_ENTRIES,
    isGraphPrimary,
    getMode,
    getCutoverState,
    requestCutover,
    rollbackToShadow,
    decidePrimary,
    graphSuperOwnerAnswer,
    graphSessionOwnerAnswer,
    graphTierAnswer,
    graphAuthorizedOwnerAnswer,
    getCutoverStats,
    notePrimaryAnswer,
    noteLiveFallback,
    noteBlockedDenial,
    _setDataDirForTests,
    _resetDataDirForTests,
    _resetCutoverStatsForTests
};
