'use strict';
/**
 * PRIME MONIR • Maya — RYZE অ্যাডাপ্টার (payload 89) — Supabase টোকেন ভল্ট (D5)।
 *
 * D5 সিদ্ধান্ত (Prime, 2026-12-06 14:10): টোকেন স্টোরেজ = Supabase।
 * প্রজেক্ট "primemonir's Project" (epadutzdborljaptcucm) কনফার্মড
 * Healthy/Active (2026-12-06 14:17) — এই মডিউল সেই প্রজেক্টের
 * `rewards_vault` টেবিলে এনক্রিপ্টেড সেশন-এন্ট্রি রাখে।
 *
 * নিরাপত্তা:
 *  - কনফিগ শুধু env থেকে: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY।
 *    আসল কী কোডে/টেস্টে কখনো লেখা হয় না — কী Railway env-এ বসবে
 *    (আলাদা ধাপ); env না থাকলে fail-closed (স্পষ্ট এরর, কোনো ফলব্যাক নয়)।
 *  - Supabase-এ যায় শুধু AES-256-GCM সিল করা (sealed) অবজেক্ট —
 *    প্লেইন টোকেন কখনো নয়। এনক্রিপশন-চাবি (MAYA_VAULT_KEY) env-এই
 *    থাকে; Supabase-র কাছে চাবি যায় না।
 *  - কী/টোকেন কখনো এরর-মেসেজে/লগে যায় না (মেসেজে শুধু অপারেশন + স্ট্যাটাস)।
 *
 * টেবিল (Supabase ড্যাশবোর্ডে একবার তৈরি করতে হবে — SQL বিল্ড ডকে):
 *   rewards_vault(user_id text, operator text, sealed jsonb,
 *                 updated_at timestamptz, PRIMARY KEY (user_id, operator))
 * RLS: service_role কী দিয়ে REST কল হয় বলে RLS বাইপাস হয় (সার্ভার-মাত্র
 * ব্যবহার); anon কী কখনো ব্যবহার হয় না।
 */

const TABLE = 'rewards_vault';

let _testFetch = null;
function setFetchForTests(fn) { _testFetch = typeof fn === 'function' ? fn : null; }

function resolveConfig(overrides = {}) {
    const url = String(overrides.url || process.env.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = String(overrides.key || process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    if (!url || !key) {
        throw new Error('Supabase ভল্ট কনফিগ নেই — SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY env-এ বসাতে হবে (Railway env, আলাদা ধাপ)।');
    }
    const fetchFn = overrides.fetchFn || _testFetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
    if (typeof fetchFn !== 'function') {
        throw new Error('Supabase ভল্টে fetch নেই — Node fetch পাওয়া যাচ্ছে না।');
    }
    return { url, key, fetchFn };
}

function restHeaders(key) {
    return {
        'apikey': key,
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
    };
}

async function restJson(cfg, method, path, body) {
    const url = `${cfg.url}/rest/v1${path}`;
    const headers = restHeaders(cfg.key);
    if (method === 'POST') headers['Prefer'] = 'resolution=merge-duplicates';
    let res;
    try {
        res = await cfg.fetchFn(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
        throw new Error('Supabase-এ পৌঁছানো যাচ্ছে না — নেট/প্রজেক্ট দেখে আবার চেষ্টা করো।');
    }
    const status = res.status;
    let json = null;
    try { const t = await res.text(); json = t ? JSON.parse(t) : null; } catch { json = null; }
    if (status < 200 || status >= 300) {
        // কী/টোকেন মেসেজে নয় — শুধু স্ট্যাটাস।
        throw new Error(`Supabase ভল্ট এরর (${method} ${TABLE}, HTTP ${status}) — টেবিল/কনফিগ দেখে আবার চেষ্টা করো।`);
    }
    return json;
}

function eqFilter(col, val) {
    return `${col}=eq.${encodeURIComponent(String(val))}`;
}

// sealed: vault.seal()-এর আউটপুট (AES-256-GCM অবজেক্ট) — যেমন আছে তেমনই জমা।
async function putEntry(cfgOverrides, userId, operatorId, sealed) {
    const cfg = resolveConfig(cfgOverrides);
    if (!sealed || typeof sealed !== 'object') throw new Error('Supabase ভল্টে শুধু সিল করা এন্ট্রি জমা হয়।');
    await restJson(cfg, 'POST', `/${TABLE}`, [{
        user_id: String(userId),
        operator: String(operatorId),
        sealed,
        updated_at: new Date().toISOString()
    }]);
    return true;
}

async function getEntry(cfgOverrides, userId, operatorId) {
    const cfg = resolveConfig(cfgOverrides);
    const rows = await restJson(cfg, 'GET', `/${TABLE}?select=sealed&${eqFilter('user_id', userId)}&${eqFilter('operator', operatorId)}`);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows[0] && rows[0].sealed ? rows[0].sealed : null;
}

async function deleteEntry(cfgOverrides, userId, operatorId) {
    const cfg = resolveConfig(cfgOverrides);
    await restJson(cfg, 'DELETE', `/${TABLE}?${eqFilter('user_id', userId)}&${eqFilter('operator', operatorId)}`);
    return true;
}

async function listOperators(cfgOverrides, userId) {
    const cfg = resolveConfig(cfgOverrides);
    const rows = await restJson(cfg, 'GET', `/${TABLE}?select=operator&${eqFilter('user_id', userId)}`);
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => String(r.operator)).filter(Boolean);
}

module.exports = {
    TABLE,
    setFetchForTests,
    resolveConfig,
    putEntry,
    getEntry,
    deleteEntry,
    listOperators
};
