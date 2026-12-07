'use strict';
/**
 * PRIME MONIR • Maya v5.0 §9 — Dual-key rotation, env-only
 * (lib/media/apiKeyRotator.js).
 *
 * Prime-র সিদ্ধান্ত (2026-12-02 07:47–07:51): চাবি কখনো সোর্স কোডে নয়,
 * শুধু Railway env var; প্রতি প্রোভাইডারে ONE env var-এ কমা-দিয়ে
 * একাধিক চাবি — একটা 401/403 দিলে পরের চাবি চেষ্টা হয়।
 *   - Leonardo: LEONARDO_API_KEY (কমা-তালিকা)
 *   - Neoxr:    NEOXR_API_KEY (কমা-তালিকা; পুরোনো একক REMINI_API_KEY
 *     ফলব্যাক হিসেবে ধরা হয় — আলাদা চাবি নয়, একই তালিকার শেষ সদস্য)
 *
 * নিয়ম:
 *   - চাবি না-থাকলে tryKeys null ফেরে — কলার লোকাল ফলব্যাকে যায়,
 *     কখনো crash/hard-fail হয় না।
 *   - rotation শুধু 401/403-এ (auth-ব্যর্থতা); 429/5xx/নেটওয়ার্ক-এররে
 *     সাথে সাথে throw — ভুল চাবি নয়, সার্ভিস-সমস্যা।
 *   - live index = শেষ সফল চাবির নম্বর (0-based ভেতরে, .doctor-এ
 *     1-based দেখায়); চাবির মান কখনো লগ/রিপোর্টে আসে না — শুধু
 *     সংখ্যা আর index।
 *   - env প্রতিবার নতুন করে পড়া হয় (fresh read) — Railway-এ env
 *     বদলালে রিস্টার্টেই নতুন তালিকা কার্যকর হয়; টেস্টে fake env দেওয়া যায়।
 */

// প্রোভাইডার-কনফিগ: একটাই সত্য-উৎস (কমান্ড + .doctor একইটা ব্যবহার করে)।
const PROVIDER_ENV = {
    LEONARDO_API_KEY: { fallbackEnvVars: [] },
    NEOXR_API_KEY: { fallbackEnvVars: ['REMINI_API_KEY'] }
};
const LEONARDO_ENV_VAR = 'LEONARDO_API_KEY';
const NEOXR_ENV_VAR = 'NEOXR_API_KEY';

/** 'a, b,, c ' → ['a', 'b', 'c'] — খালি/স্পেস-অংশ বাদ। */
function parseKeyList(raw) {
    if (raw == null) return [];
    return String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
}

/** axios-এরর: response.status 401/403 হলে auth-ব্যর্থতা। */
function isAuthError(err) {
    const status = err?.response?.status;
    return status === 401 || status === 403;
}

function dedupe(list) {
    const seen = new Set();
    const out = [];
    for (const k of list) {
        if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
    return out;
}

/**
 * এক প্রোভাইডারের rotator। opts: { env (default process.env),
 * fallbackEnvVars (string[]) }। live index ইনস্ট্যান্স-স্টেট — singleton
 * (getRotator) ব্যবহার করলে প্রসেস-জুড়ে একটাই থাকে, .doctor-ও সেটাই দেখে।
 */
function createKeyRotator(envVarName, opts = {}) {
    const env = opts.env || process.env;
    const fallbackEnvVars = Array.isArray(opts.fallbackEnvVars)
        ? opts.fallbackEnvVars
        : (PROVIDER_ENV[envVarName]?.fallbackEnvVars || []);
    let live = 0;

    function keys() {
        const list = [...parseKeyList(env[envVarName])];
        for (const fb of fallbackEnvVars) list.push(...parseKeyList(env[fb]));
        return dedupe(list);
    }

    function liveIndex() {
        const ks = keys();
        if (!ks.length) return null;
        return live % ks.length;
    }

    function health() {
        return { envVar: envVarName, configured: keys().length, liveIndex: liveIndex() };
    }

    /**
     * fn(key, index) চেষ্টা করো — live index থেকে শুরু, তালিকা একবার
     * ঘুরে (wrap)। সফল হলে live index সেই চাবিতে বসে। 401/403 হলে
     * পরের চাবি; অন্য এররে সাথে সাথে throw। চাবি না-থাকলে null
     * (allowEmpty হলে fn('') একবার — চাবি-ছাড়া কাস্টম টেমপ্লেটের জন্য)।
     */
    async function tryKeys(fn, { allowEmpty = false } = {}) {
        const ks = keys();
        if (!ks.length) {
            if (!allowEmpty) return null;
            return await fn('', -1);
        }
        const start = live % ks.length;
        let lastErr = null;
        for (let step = 0; step < ks.length; step++) {
            const idx = (start + step) % ks.length;
            try {
                const out = await fn(ks[idx], idx);
                live = idx;
                return out;
            } catch (err) {
                if (!isAuthError(err)) throw err;
                lastErr = err;
            }
        }
        // সব চাবি 401/403 দিয়েছে — শেষ এররটাই আসল কারণ (annotated)।
        if (lastErr) lastErr.allKeysFailed = true;
        throw lastErr || new Error('all keys failed authentication');
    }

    return { envVar: envVarName, keys, liveIndex, health, tryKeys };
}

// ---- Singleton (প্রসেস-জুড়ে একটাই live index প্রতি env var) ----
const singletons = new Map();
function getRotator(envVarName) {
    if (!singletons.has(envVarName)) {
        singletons.set(envVarName, createKeyRotator(envVarName));
    }
    return singletons.get(envVarName);
}

/** .doctor --deep-এর জন্য: প্রতি প্রোভাইডারে সংখ্যা + live index (মান নয়)। */
function getApiKeyHealth() {
    return {
        leonardo: getRotator(LEONARDO_ENV_VAR).health(),
        neoxr: getRotator(NEOXR_ENV_VAR).health()
    };
}

/** টেস্ট-সিম (শুধু টেস্টে): singleton-স্টেট রিসেট। */
function _resetRotators() {
    singletons.clear();
}

module.exports = {
    parseKeyList,
    isAuthError,
    createKeyRotator,
    getRotator,
    getApiKeyHealth,
    _resetRotators,
    PROVIDER_ENV,
    LEONARDO_ENV_VAR,
    NEOXR_ENV_VAR
};
