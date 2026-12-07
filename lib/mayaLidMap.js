'use strict';
/**
 * Maya M5 — LID ↔ Phone mapping (gateway capability, waha-core adapt).
 *
 * WAHA উৎস: `lids.controller.ts:40-91` (list/count/get-by-LID/get-by-phone)
 * + `LidMappingKeyStore.ts` (Baileys `lid-mapping` সিগন্যাল-স্টোর wrapper:
 * `<pnUser> => <lidUser>` ও `<lidUser>_reverse => <pnUser>`; শুধু
 * digit-only জোড়াই বৈধ)।
 * Maya শেল নতুন (CJS) — স্টোর per-tenant `lid_map.json`
 * (mayaAtomicStore envelope + lock)।
 *
 * ── lib/identityGraph.js-এর সাথে ইন্টারফেস (Final Directive §2, D2-5) ──
 * identityGraph.js এখনো মিররে নেই (৩৮ প্যাচের D2-1..D2-5-এ আসবে); এই
 * মডিউল তার আগের standalone ম্যাপিং-স্টোর। চুক্তি:
 *  - জোড়া-আকৃতি: { lid: '<digits>@lid', pn: '<digits>@s.whatsapp.net',
 *    source: 'manual'|'passive'|'identity-graph', learnedAt: <ms> }।
 *  - conflict-প্রত্যাখ্যান (fail-closed): একই ফোনে অন্য LID, বা একই LID-এ
 *    অন্য ফোন এলে overwrite নয় — { ok:false, error:'conflict' }।
 *  - ROOT-সুরক্ষা: opts-এ rootPhone/rootLid দিলে learn() সেই জোড়া
 *    প্রত্যাখ্যান করে ({ ok:false, error:'root-protected' }) — Q4 অনুযায়ী
 *    শেখা root-LID শুধু pending-কিউ + Prime-র Self-Chat confirm-এ
 *    ROOT-000-এ যোগ হয়; এই স্টোর কখনো নীরবে root শেখে না।
 *  - D2-5 কাটওভারে identityGraph এই ফাইল (per-tenant lid_map.json)
 *    dual-read করবে, তারপর identity_graph.json-ই primary হবে; তখন এই
 *    মডিউল delegate/wrapper হবে (M5-WIRING.md দেখো)।
 *  - mayaCore.js-এর registerLidMapping-এর পাশে identityGraph.learnAlias
 *    কলের জায়গায় এই store.learn(..., 'identity-graph') বসবে।
 */

const path = require('path');

const mayaAtomicStore = require('./mayaAtomicStore');

const LID_MAP_FILE = 'lid_map.json';

function _digitsOnly(raw) {
    return String(raw == null ? '' : raw).replace(/\D/g, '');
}

function normalizePhone(raw) {
    let d = _digitsOnly(raw);
    if (!d) return null;
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    if (d.length < 8 || d.length > 15) return null;
    return d + '@s.whatsapp.net';
}

function normalizeLid(raw) {
    const d = _digitsOnly(raw);
    if (!d || d.length < 5 || d.length > 20) return null;
    return d + '@lid';
}

function isLid(jid) {
    if (typeof jid !== 'string') return false;
    const at = jid.indexOf('@lid');
    return at > 0 && jid.slice(at) === '@lid' && /^\d+$/.test(jid.slice(0, at));
}

function isPhoneJid(jid) {
    if (typeof jid !== 'string') return false;
    const at = jid.indexOf('@s.whatsapp.net');
    return at > 0 && jid.slice(at) === '@s.whatsapp.net' && /^\d+$/.test(jid.slice(0, at));
}

function isChatJid(jid) {
    if (typeof jid !== 'string' || !jid) return false;
    return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@g.us') || jid.endsWith('@lid');
}

function _isSafeTenantId(tenantId) {
    if (typeof tenantId !== 'string' || tenantId.length === 0) return false;
    if (tenantId === '.' || tenantId === '..' || tenantId === 'unknown') return false;
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tenantId);
}

function _tenantFilePath(tenantId, baseDir) {
    const id = _isSafeTenantId(tenantId) ? tenantId : 'root';
    const root = baseDir
        ? path.resolve(String(baseDir))
        : path.resolve(process.cwd(), 'data', 'tenants', id);
    const resolved = path.resolve(root, LID_MAP_FILE);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error('[mayaLidMap] containment ব্যর্থ: ' + LID_MAP_FILE);
    }
    return resolved;
}

function _unwrap(raw) {
    if (raw && typeof raw === 'object' && raw.payload && typeof raw.payload === 'object') return raw.payload;
    if (raw && typeof raw === 'object' && Array.isArray(raw.pairs)) return raw;
    return null;
}

function _sanitize(data) {
    const out = { version: 1, pairs: [] };
    if (data && typeof data === 'object' && Array.isArray(data.pairs)) {
        const seenPn = new Set();
        const seenLid = new Set();
        for (const p of data.pairs) {
            if (!p || typeof p !== 'object') continue;
            const pn = normalizePhone(p.pn);
            const lid = normalizeLid(p.lid);
            if (!pn || !lid) continue;
            if (seenPn.has(pn) || seenLid.has(lid)) continue;
            seenPn.add(pn);
            seenLid.add(lid);
            out.pairs.push({
                lid,
                pn,
                source: typeof p.source === 'string' ? p.source : 'manual',
                learnedAt: Number(p.learnedAt) || Date.now()
            });
        }
    }
    return out;
}

function createLidMap(opts = {}) {
    const tenantId = _isSafeTenantId(opts.tenantId) ? opts.tenantId : 'root';
    const filePath = _tenantFilePath(tenantId, opts.baseDir);
    const rootPhone = normalizePhone(opts.rootPhone || '');
    const rootLid = normalizeLid(opts.rootLid || '');

    function load() {
        const raw = mayaAtomicStore.readJson(filePath, null);
        return _sanitize(_unwrap(raw));
    }

    function save(data) {
        return mayaAtomicStore.atomicWriteJson(filePath, _sanitize(data), { envelope: true, tenantId });
    }

    function _isRootPair(pn, lid) {
        if (rootPhone && pn === rootPhone) return true;
        if (rootLid && lid === rootLid) return true;
        return false;
    }

    function learn(pnRaw, lidRaw, source) {
        const pn = normalizePhone(pnRaw);
        const lid = normalizeLid(lidRaw);
        if (!pn || !lid) return { ok: false, error: 'invalid' };
        if (_isRootPair(pn, lid)) return { ok: false, error: 'root-protected' };
        const data = load();
        const byPn = data.pairs.find((p) => p.pn === pn);
        if (byPn) {
            if (byPn.lid === lid) return { ok: true, pair: { lid: byPn.lid, pn: byPn.pn }, duplicate: true };
            return { ok: false, error: 'conflict' };
        }
        const byLid = data.pairs.find((p) => p.lid === lid);
        if (byLid) return { ok: false, error: 'conflict' };
        const pair = {
            lid,
            pn,
            source: typeof source === 'string' && source ? source : 'manual',
            learnedAt: Date.now()
        };
        data.pairs.push(pair);
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true, pair: { lid: pair.lid, pn: pair.pn } };
    }

    function getPhoneByLid(lidRaw) {
        const lid = normalizeLid(lidRaw);
        if (!lid) return null;
        const hit = load().pairs.find((p) => p.lid === lid);
        return hit ? hit.pn : null;
    }

    function getLidByPhone(pnRaw) {
        const pn = normalizePhone(pnRaw);
        if (!pn) return null;
        const hit = load().pairs.find((p) => p.pn === pn);
        return hit ? hit.lid : null;
    }

    function removeByLid(lidRaw) {
        const lid = normalizeLid(lidRaw);
        if (!lid) return { ok: false, error: 'invalid' };
        const data = load();
        const before = data.pairs.length;
        data.pairs = data.pairs.filter((p) => p.lid !== lid);
        if (data.pairs.length === before) return { ok: false, error: 'not-found' };
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function removeByPhone(pnRaw) {
        const pn = normalizePhone(pnRaw);
        if (!pn) return { ok: false, error: 'invalid' };
        const data = load();
        const before = data.pairs.length;
        data.pairs = data.pairs.filter((p) => p.pn !== pn);
        if (data.pairs.length === before) return { ok: false, error: 'not-found' };
        if (!save(data)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function listAll() {
        return load().pairs.map((p) => ({ lid: p.lid, pn: p.pn, source: p.source }));
    }

    function count() {
        return load().pairs.length;
    }

    return {
        filePath,
        learn,
        getPhoneByLid,
        getLidByPhone,
        removeByLid,
        removeByPhone,
        listAll,
        count
    };
}

module.exports = {
    LID_MAP_FILE,
    normalizePhone,
    normalizeLid,
    isLid,
    isPhoneJid,
    isChatJid,
    createLidMap
};
