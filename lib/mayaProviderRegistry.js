'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — প্রোভাইডার রেজিস্ট্রি + প্রিসেট +
 * ফলব্যাক অবজারভার।
 *
 * ধারণার উৎস: nanobot `providers/registry.py` (৪৭ ProviderSpec) +
 * `providers/fallback_provider.py` (FallbackProvider + অবজারভার) +
 * botpress `interfaces/llm` (এক `generateContent`, অনেক প্রোভাইডার)।
 * Python/TS কোড কিছুই নেওয়া হয়নি — Maya-র আসল প্রোভাইডারদের (gemini /
 * groq / openrouter / backup) জন্য নতুন করে CJS-এ লেখা।
 *
 * গুরুত্বপূর্ণ সীমা — এই মডিউল AI কল করে না, AI পথ নতুন করে লেখে না:
 *  - lib/aiOrchestrator.js-ই একমাত্র কল-পথ (সেটা ছোঁয়া হয়নি)।
 *  - এই মডিউল শুধু বলে: কোন প্রোভাইডার আগে চেষ্টা করবে (স্পেক + প্রিসেট
 *    + আসলে কোন চাবি কনফিগার করা আছে), আর ফলব্যাকের ঘটনা রেকর্ড করে
 *    (কোন প্রোভাইডার উত্তর দিল/ফেল করল — `.model` রিপোর্টের জন্য)।
 *  - orchestrator-এর প্রতিটি চেষ্টায় record() ডাকা wiring-এর কাজ
 *    (M6-WIRING.md দেখো)।
 *
 * চাবির মান কখনো পড়া/লগ করা হয় না — শুধু env-এ নামটা আছে কিনা দেখা হয়।
 * dataDir: opts.dataDir → env MAYA_M6_DATA_DIR → <cwd>/data।
 */

const fs = require('fs');
const path = require('path');
const { atomicWriteJson, readJson } = require('./mayaAtomicStore');

const PRESET_FILE = 'model-preset.json';
const OBSERVER_FILE = 'provider-fallback.json';
const MAX_OBSERVER_EVENTS = 200;

// Maya-র আসল প্রোভাইডার — মডেল তালিকা lib/aiOrchestrator.js FALLBACK_MODELS
// থেকে নেওয়া (একমাত্র সত্যের উৎস; এখানে কপি নয়, রেফারেন্স)।
const PROVIDER_SPECS = Object.freeze([
    Object.freeze({
        name: 'gemini',
        displayName: 'Gemini',
        kind: 'cloud',
        envKeys: Object.freeze(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_KEY', 'VERTEX_API_KEY']),
        models: Object.freeze(['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash-lite', 'gemini-2.0-flash'])
    }),
    Object.freeze({
        name: 'groq',
        displayName: 'Groq',
        kind: 'cloud',
        envKeys: Object.freeze(['GROQ_API_KEY', 'GROQ_KEY']),
        models: Object.freeze(['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'])
    }),
    Object.freeze({
        name: 'openrouter',
        displayName: 'OpenRouter',
        kind: 'cloud',
        envKeys: Object.freeze(['OPENROUTER_API_KEY', 'OPENROUTER_KEY', 'OR_API_KEY']),
        models: Object.freeze(['openrouter/free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free'])
    }),
    Object.freeze({
        name: 'backup',
        displayName: 'লোকাল ব্যাকআপ',
        kind: 'local',
        envKeys: Object.freeze([]),
        models: Object.freeze(['reflex'])
    })
]);

const PRESETS = Object.freeze({
    auto: Object.freeze({
        order: Object.freeze(['gemini', 'groq', 'openrouter', 'backup']),
        description: 'অটো — জেমিনি আগে, তারপর গ্রোক, ওপেনরাউটার'
    }),
    fast: Object.freeze({
        order: Object.freeze(['groq', 'gemini', 'openrouter', 'backup']),
        description: 'দ্রুত — গ্রোক আগে (কম ল্যাটেন্সি)'
    }),
    smart: Object.freeze({
        order: Object.freeze(['gemini', 'openrouter', 'groq', 'backup']),
        description: 'স্মার্ট — জেমিনি আগে, তারপর ফ্রি মডেল'
    }),
    cheap: Object.freeze({
        order: Object.freeze(['openrouter', 'groq', 'gemini', 'backup']),
        description: 'সাশ্রয়ী — ফ্রি মডেল আগে'
    })
});

function _unwrapState(parsed, fallback) {
    if (parsed && typeof parsed === 'object' && parsed.payload !== undefined && parsed.version !== undefined) {
        return parsed.payload;
    }
    if (parsed && typeof parsed === 'object') return parsed;
    return fallback;
}

function resolveDataDir(opts) {
    if (opts && typeof opts.dataDir === 'string' && opts.dataDir) return opts.dataDir;
    if (process.env.MAYA_M6_DATA_DIR) return process.env.MAYA_M6_DATA_DIR;
    return path.join(process.cwd(), 'data');
}

function getSpec(name) {
    return PROVIDER_SPECS.find((s) => s.name === String(name || '')) || null;
}

function listPresets() {
    return Object.keys(PRESETS).map((name) => ({ name, order: [...PRESETS[name].order], description: PRESETS[name].description }));
}

function getPreset(name) {
    return PRESETS[String(name || '')] || null;
}

// শুধু উপস্থিতি যাচাই — মান কখনো পড়া হয় না, লগ করা হয় না।
function detectConfigured(env) {
    const e = env || process.env;
    const out = {};
    for (const spec of PROVIDER_SPECS) {
        if (spec.kind === 'local') { out[spec.name] = true; continue; }
        out[spec.name] = spec.envKeys.some((k) => !!e[k]);
    }
    return out;
}

function getProviderOrder(opts) {
    const o = opts || {};
    const preset = getPreset(o.preset) || PRESETS.auto;
    const configured = o.configured || detectConfigured(o.env);
    const order = [];
    for (const name of preset.order) {
        if (name === 'backup') { order.push('backup'); continue; }
        if (configured[name]) order.push(name);
    }
    if (!order.length) return ['backup'];
    return order;
}

function getActivePreset(opts) {
    const file = path.join(resolveDataDir(opts), PRESET_FILE);
    const state = _unwrapState(readJson(file, null), { preset: 'auto' });
    return PRESETS[state && state.preset] ? state.preset : 'auto';
}

function setActivePreset(name, opts) {
    if (!PRESETS[String(name || '')]) return false;
    const file = path.join(resolveDataDir(opts), PRESET_FILE);
    return atomicWriteJson(file, { preset: String(name), updatedAt: Date.now() }, { envelope: true });
}

// --- ফলব্যাক অবজারভার ---------------------------------------------------------
function createFallbackObserver(opts) {
    const maxEvents = Math.max(10, Math.min(Number((opts && opts.maxEvents) || MAX_OBSERVER_EVENTS), 1000));
    const events = [];
    const stats = {};
    for (const spec of PROVIDER_SPECS) {
        stats[spec.name] = { attempts: 0, ok: 0, fail: 0, lastOkAt: 0, lastFailAt: 0, totalLatencyMs: 0 };
    }
    function record(provider, outcome) {
        const name = String(provider || '');
        if (!stats[name]) return false;
        const ok = !!(outcome && outcome.ok);
        const latencyMs = Math.max(0, Number((outcome && outcome.latencyMs) || 0));
        const st = stats[name];
        st.attempts++;
        if (ok) { st.ok++; st.lastOkAt = Date.now(); } else { st.fail++; st.lastFailAt = Date.now(); }
        st.totalLatencyMs += latencyMs;
        events.push({ provider: name, ok, latencyMs, error: ok ? '' : String((outcome && outcome.error) || 'failed').slice(0, 80), at: Date.now() });
        while (events.length > maxEvents) events.shift();
        return true;
    }
    function getStats() {
        const out = {};
        for (const [name, st] of Object.entries(stats)) {
            out[name] = {
                attempts: st.attempts,
                ok: st.ok,
                fail: st.fail,
                lastOkAt: st.lastOkAt,
                lastFailAt: st.lastFailAt,
                avgLatencyMs: st.attempts ? Math.round(st.totalLatencyMs / st.attempts) : 0
            };
        }
        return out;
    }
    function getReport() {
        const s = getStats();
        return Object.keys(s).map((name) => ({
            provider: name,
            displayName: (getSpec(name) || {}).displayName || name,
            ...s[name]
        }));
    }
    function reset() {
        events.length = 0;
        for (const st of Object.values(stats)) {
            st.attempts = 0; st.ok = 0; st.fail = 0;
            st.lastOkAt = 0; st.lastFailAt = 0; st.totalLatencyMs = 0;
        }
    }
    return { record, getStats, getReport, reset, events };
}

function saveObserverStats(observer, opts) {
    if (!observer || typeof observer.getStats !== 'function') return false;
    const file = path.join(resolveDataDir(opts), OBSERVER_FILE);
    return atomicWriteJson(file, { stats: observer.getStats(), updatedAt: Date.now() }, { envelope: true });
}

function loadObserverStats(opts) {
    const file = path.join(resolveDataDir(opts), OBSERVER_FILE);
    const state = _unwrapState(readJson(file, null), { stats: {} });
    return (state && state.stats) || {};
}

module.exports = {
    PROVIDER_SPECS,
    PRESETS,
    PRESET_FILE,
    OBSERVER_FILE,
    resolveDataDir,
    getSpec,
    listPresets,
    getPreset,
    detectConfigured,
    getProviderOrder,
    getActivePreset,
    setActivePreset,
    createFallbackObserver,
    saveObserverStats,
    loadObserverStats
};
