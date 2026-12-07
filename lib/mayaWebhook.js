'use strict';
/**
 * Maya M5 — Webhook fan-out (gateway capability, evolution-api + waha-core adapt).
 *
 * Evolution উৎস: `Events` enum (`wa.types.ts:5-38`, ৩২ ইভেন্ট) + fan-out
 * `event.manager.ts:115-134` — সাইনিং ছাড়া পাঠায় (আপস্ট্রিমের ঘাটতি)।
 * WAHA উৎস: `WebhookPlugin.ts` + `WebhookPlugin.sender.ts` (HMAC sha512,
 * X-Webhook-* হেডার, axios-retry ১৫ চেষ্টা) + `webhooks.config.dto.ts`
 * (retries/policy/customHeaders) + `enums.dto.ts` (৩২ ইভেন্ট)।
 * Maya শেল নতুন (CJS, Node বিল্টইন http/https + crypto — axios নয়)।
 *
 * Q6-সিদ্ধান্ত (প্ল্যান): ডিফল্ট OFF, শুধু ওনার চালু/কনফিগার করবেন;
 * আপস্ট্রিমের মতো সাইনিং-ছাড়া নয় — প্রতিটি POST-এ HMAC স্বাক্ষর বাধ্যতামূলক
 * (secret থাকলে; secret ছাড়া endpoint যোগ করা যায় না)।
 *
 * পার্থক্য (ইচ্ছাকৃত, নথিভুক্ত):
 *  - HMAC sha256 (WAHA sha512) — GitHub/Stripe-মান, ছোট স্বাক্ষর।
 *  - সর্বোচ্চ ৩ চেষ্টা (WAHA ১৫) — চ্যাট-বটে ১৫ বার পুনরায় পাঠানো স্প্যাম;
 *    নেটওয়ার্ক-এরর / 5xx / 429-এই পুনরায় চেষ্টা (4xx-এ নয়)।
 *  - সিকোয়েনশিয়াল ডেলিভারি (প্যারালেল নয়) — ৪ GB হোস্টে CPU/RAM বাঁচে।
 *  - SSRF-গার্ড: শুধু http(s); লিটারেল প্রাইভেট/লুপব্যাক IP + localhost
 *    + URL-এ credentials নিষিদ্ধ। হোস্টনেম-ভিত্তিক প্রাইভেট টার্গেট
 *    (DNS-rebinding) ধরা যায় না — সীমা হিসেবে REPORT.md-এ নথিভুক্ত।
 *
 * স্টোর: per-tenant `maya_webhooks.json` (mayaAtomicStore envelope + lock)।
 * ফাইলে endpoint-এর HMAC secret থাকে — data/tenants/ প্রিফিক্স CI H2
 * গার্ডে আগেই আছে; .backup-এর skip-তালিকায় রাখতে হবে (M5-WIRING.md)।
 * কখনো লগ/রিপ্লাইতে secret ছাপা হয় না; `.webhook secret` কমান্ডও secret
 * প্রতিধ্বনি করে না।
 */

const crypto = require('crypto');
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');

const mayaAtomicStore = require('./mayaAtomicStore');

const WEBHOOK_FILE = 'maya_webhooks.json';
const MAX_ENDPOINTS = 10;
const MAX_EVENTS_PER_ENDPOINT = 32;
const MAX_URL_LEN = 500;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 1000;
const DEFAULT_TIMEOUT_MS = 5000;
const RETRY_POLICIES = Object.freeze(['constant', 'linear', 'exponential']);

// Evolution-এর ৩২ + WAHA-র ৩২ ইভেন্টের Maya-নামে সাবসেট (১৭টি)।
const WEBHOOK_EVENTS = Object.freeze([
    'message.received',
    'message.sent',
    'message.edited',
    'message.deleted',
    'message.reaction',
    'group.join',
    'group.leave',
    'group.update',
    'presence.update',
    'session.status',
    'call.received',
    'call.rejected',
    'label.upsert',
    'label.chat.added',
    'label.chat.deleted',
    'poll.vote',
    'webhook.test'
]);

const DEFAULT_WEBHOOK_CONFIG = Object.freeze({
    enabled: false,
    endpoints: [],
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    baseDelayMs: DEFAULT_BASE_DELAY_MS,
    policy: 'exponential',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    // Prime's decision 2026-11-30 17:27: `message.received` payloads carry
    // METADATA ONLY by default — message text is NEVER sent unless an owner
    // explicitly enables it (stored config `includeMessageText: true`).
    includeMessageText: false
});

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
    const resolved = path.resolve(root, WEBHOOK_FILE);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error('[mayaWebhook] containment ব্যর্থ: ' + WEBHOOK_FILE);
    }
    return resolved;
}

function _unwrap(raw) {
    if (raw && typeof raw === 'object' && raw.payload && typeof raw.payload === 'object') return raw.payload;
    if (raw && typeof raw === 'object' && Array.isArray(raw.endpoints)) return raw;
    return null;
}

function _defaultConfig() {
    return { enabled: false, endpoints: [], maxAttempts: DEFAULT_MAX_ATTEMPTS, baseDelayMs: DEFAULT_BASE_DELAY_MS, policy: 'exponential', timeoutMs: DEFAULT_TIMEOUT_MS, includeMessageText: false };
}

function _sanitizeConfig(cfg) {
    const out = _defaultConfig();
    if (cfg && typeof cfg === 'object') {
        out.enabled = cfg.enabled === true;
        // Opt-in only: any non-true value (including missing) stays false.
        out.includeMessageText = cfg.includeMessageText === true;
        if (Number.isFinite(Number(cfg.maxAttempts))) {
            out.maxAttempts = Math.max(1, Math.min(5, Math.trunc(Number(cfg.maxAttempts))));
        }
        if (Number.isFinite(Number(cfg.baseDelayMs))) {
            out.baseDelayMs = Math.max(100, Math.min(30000, Math.trunc(Number(cfg.baseDelayMs))));
        }
        if (RETRY_POLICIES.includes(cfg.policy)) out.policy = cfg.policy;
        if (Number.isFinite(Number(cfg.timeoutMs))) {
            out.timeoutMs = Math.max(1000, Math.min(30000, Math.trunc(Number(cfg.timeoutMs))));
        }
        if (Array.isArray(cfg.endpoints)) {
            out.endpoints = cfg.endpoints
                .filter((e) => e && typeof e === 'object' && typeof e.url === 'string')
                .slice(0, MAX_ENDPOINTS)
                .map((e) => ({
                    id: String(e.id || ''),
                    url: String(e.url),
                    events: Array.isArray(e.events) ? e.events.filter((x) => WEBHOOK_EVENTS.includes(x) || x === '*') : [],
                    secret: typeof e.secret === 'string' ? e.secret : null,
                    enabled: e.enabled !== false,
                    createdAt: Number(e.createdAt) || Date.now()
                }));
        }
    }
    return out;
}

function _isPrivateIp(host) {
    if (net.isIP(host) === 4) {
        if (host === '0.0.0.0') return true;
        const parts = host.split('.').map(Number);
        if (parts[0] === 127) return true;
        if (parts[0] === 10) return true;
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
        if (parts[0] === 192 && parts[1] === 168) return true;
        if (parts[0] === 169 && parts[1] === 254) return true;
        return false;
    }
    if (net.isIP(host) === 6) {
        const h = host.toLowerCase();
        if (h === '::1' || h === '::') return true;
        if (h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) return true;
        return false;
    }
    return false;
}

/**
 * Endpoint-URL যাচাই — { ok, error? }। শুধু http(s); localhost/প্রাইভেট
 * IP/credentials নিষিদ্ধ। হোস্টনেম-ভিত্তিক প্রাইভেট টার্গেট ধরা যায় না
 * (DNS-rebinding সীমা — REPORT.md দেখো)।
 */
function validateEndpointUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return { ok: false, error: 'URL খালি' };
    if (url.length > MAX_URL_LEN) return { ok: false, error: 'URL সর্বোচ্চ ' + MAX_URL_LEN + ' অক্ষর' };
    let u;
    try { u = new URL(url.trim()); } catch { return { ok: false, error: 'URL ভুল' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { ok: false, error: 'শুধু http(s) URL চলবে' };
    }
    if (u.username || u.password) return { ok: false, error: 'URL-এ ইউজার/পাসওয়ার্ড নিষিদ্ধ' };
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || _isPrivateIp(host)) {
        return { ok: false, error: 'প্রাইভেট/লোকাল ঠিকানায় webhook পাঠানো যাবে না' };
    }
    return { ok: true };
}

function validateEvents(events) {
    const unknown = [];
    const known = [];
    for (const e of Array.isArray(events) ? events : []) {
        const name = String(e || '').trim();
        if (!name) continue;
        if (name === '*') { known.push('*'); continue; }
        if (WEBHOOK_EVENTS.includes(name)) known.push(name);
        else unknown.push(name);
    }
    if (known.length === 0) return { ok: false, events: [], unknown };
    if (known.length > MAX_EVENTS_PER_ENDPOINT) return { ok: false, events: [], unknown, error: 'ইভেন্ট সর্বোচ্চ ' + MAX_EVENTS_PER_ENDPOINT + 'টি' };
    return { ok: true, events: [...new Set(known)], unknown };
}

function signPayload(secret, body) {
    if (typeof secret !== 'string' || !secret) return null;
    return crypto.createHmac('sha256', secret).update(String(body)).digest('hex');
}

function verifySignature(secret, body, signature) {
    if (typeof secret !== 'string' || !secret || typeof signature !== 'string') return false;
    const expected = 'sha256=' + signPayload(secret, body);
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length) return false;
    try { return crypto.timingSafeEqual(a, b); } catch { return false; }
}

function buildHeaders(opts) {
    const headers = {
        'Content-Type': 'application/json',
        'X-Maya-Event': String(opts.event || ''),
        'X-Maya-Request-Id': String(opts.requestId || crypto.randomBytes(8).toString('hex')),
        'X-Maya-Timestamp': String(opts.timestamp || Date.now()),
        'User-Agent': 'Maya/1.0.0'
    };
    const sig = signPayload(opts.secret, opts.body);
    if (sig) {
        headers['X-Maya-Signature'] = 'sha256=' + sig;
        headers['X-Maya-Signature-Algorithm'] = 'sha256';
    }
    return headers;
}

/**
 * পুনরায়-চেষ্টার বিরতি (WAHA-র delay-নীতি — 0–20% jitter সহ)।
 * attempt: 1-ভিত্তিক (১ম ব্যর্থতার পরের বিরতি = attempt 1)।
 */
function computeRetryDelay(attempt, baseDelayMs, policy) {
    const base = Math.max(0, Number(baseDelayMs) || 0);
    const n = Math.max(1, Math.trunc(Number(attempt) || 1));
    let delay;
    if (policy === 'linear') delay = base * n;
    else if (policy === 'constant') delay = base;
    else delay = Math.pow(2, n - 1) * base;
    return Math.round(delay + delay * 0.2 * Math.random());
}

function _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function _postJson(url, body, headers, timeoutMs) {
    return new Promise((resolve) => {
        let u;
        try { u = new URL(url); } catch { return resolve({ ok: false, error: 'bad-url' }); }
        const isHttps = u.protocol === 'https:';
        const lib = isHttps ? https : http;
        let done = false;
        const finish = (r) => { if (!done) { done = true; resolve(r); } };
        let req;
        try {
            req = lib.request({
                hostname: u.hostname,
                port: u.port ? Number(u.port) : (isHttps ? 443 : 80),
                path: (u.pathname || '/') + (u.search || ''),
                method: 'POST',
                headers,
                timeout: timeoutMs
            }, (res) => {
                let buf = '';
                res.on('data', (c) => { if (buf.length < 4096) buf += String(c); });
                res.on('end', () => finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode }));
            });
        } catch (e) {
            return finish({ ok: false, error: String((e && e.message) || e) });
        }
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', (e) => finish({ ok: false, error: String((e && e.message) || e) }));
        try { req.write(body); req.end(); } catch (e) { finish({ ok: false, error: String((e && e.message) || e) }); }
    });
}

function _shouldRetry(result, attempt, maxAttempts) {
    if (attempt >= maxAttempts) return false;
    if (result.ok) return false;
    if (typeof result.status === 'number') {
        return result.status === 429 || result.status >= 500;
    }
    return true;
}

/**
 * এক endpoint-এ এক ইভেন্ট পাঠানো (retry সহ)। কখনো throw নয়।
 * opts.postFn দিয়ে নেটওয়ার্ক mock করা যায় (টেস্ট)।
 */
async function deliver(endpoint, event, payload, opts = {}) {
    const maxAttempts = Math.max(1, Math.min(5, Math.trunc(Number(opts.maxAttempts) || DEFAULT_MAX_ATTEMPTS)));
    const baseDelayMs = Number(opts.baseDelayMs || DEFAULT_BASE_DELAY_MS);
    const policy = RETRY_POLICIES.includes(opts.policy) ? opts.policy : 'exponential';
    const timeoutMs = Number(opts.timeoutMs || DEFAULT_TIMEOUT_MS);
    const body = JSON.stringify({ event, timestamp: Date.now(), data: payload == null ? {} : payload });
    const headers = buildHeaders({ event, body, secret: endpoint.secret });
    const postFn = typeof opts.postFn === 'function' ? opts.postFn : _postJson;
    let last = { ok: false, error: 'no-attempt' };
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let result;
        try {
            result = await postFn(endpoint.url, body, headers, timeoutMs);
        } catch (e) {
            result = { ok: false, error: String((e && e.message) || e) };
        }
        last = { ok: !!result.ok, status: result.status, error: result.error, attempts: attempt };
        if (result.ok) return last;
        if (!_shouldRetry(result, attempt, maxAttempts)) return last;
        await _sleep(computeRetryDelay(attempt, baseDelayMs, policy));
    }
    return last;
}

function createWebhookStore(opts = {}) {
    const tenantId = _isSafeTenantId(opts.tenantId) ? opts.tenantId : 'root';
    const filePath = _tenantFilePath(tenantId, opts.baseDir);

    function load() {
        const raw = mayaAtomicStore.readJson(filePath, null);
        const cfg = _sanitizeConfig(_unwrap(raw));
        return cfg;
    }

    function save(cfg) {
        const clean = _sanitizeConfig(cfg);
        return mayaAtomicStore.atomicWriteJson(filePath, clean, { envelope: true, tenantId });
    }

    function getConfig() { return load(); }

    function setEnabled(enabled) {
        const cfg = load();
        cfg.enabled = enabled === true;
        if (!save(cfg)) return { ok: false, error: 'save-failed' };
        return { ok: true, enabled: cfg.enabled };
    }

    function addEndpoint(url, events, secret) {
        const urlCheck = validateEndpointUrl(url);
        if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
        const evCheck = validateEvents(events);
        if (!evCheck.ok) {
            if (evCheck.unknown.length > 0) return { ok: false, error: 'অচেনা ইভেন্ট: ' + evCheck.unknown.join(', ') };
            return { ok: false, error: evCheck.error || 'অন্তত ১টি ইভেন্ট দাও' };
        }
        if (typeof secret !== 'string' || secret.length < 8) {
            return { ok: false, error: 'HMAC secret অন্তত ৮ অক্ষর হতে হবে' };
        }
        const cfg = load();
        if (cfg.endpoints.length >= MAX_ENDPOINTS) {
            return { ok: false, error: 'সর্বোচ্চ ' + MAX_ENDPOINTS + 'টি endpoint' };
        }
        const normUrl = String(url).trim();
        if (cfg.endpoints.some((e) => e.url === normUrl)) {
            return { ok: false, error: 'এই URL আগেই যোগ করা আছে' };
        }
        const endpoint = {
            id: 'wh_' + crypto.randomBytes(4).toString('hex'),
            url: normUrl,
            events: evCheck.events,
            secret,
            enabled: true,
            createdAt: Date.now()
        };
        cfg.endpoints.push(endpoint);
        if (!save(cfg)) return { ok: false, error: 'save-failed' };
        return { ok: true, endpoint: { id: endpoint.id, url: endpoint.url, events: endpoint.events, enabled: true } };
    }

    function removeEndpoint(idOrUrl) {
        const cfg = load();
        const key = String(idOrUrl || '').trim();
        const before = cfg.endpoints.length;
        cfg.endpoints = cfg.endpoints.filter((e) => e.id !== key && e.url !== key);
        if (cfg.endpoints.length === before) return { ok: false, error: 'endpoint পাওয়া যায়নি' };
        if (!save(cfg)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function setSecret(idOrUrl, secret) {
        if (typeof secret !== 'string' || secret.length < 8) {
            return { ok: false, error: 'HMAC secret অন্তত ৮ অক্ষর হতে হবে' };
        }
        const cfg = load();
        const key = String(idOrUrl || '').trim();
        const ep = cfg.endpoints.find((e) => e.id === key || e.url === key);
        if (!ep) return { ok: false, error: 'endpoint পাওয়া যায়নি' };
        ep.secret = secret;
        if (!save(cfg)) return { ok: false, error: 'save-failed' };
        return { ok: true };
    }

    function setEndpointEnabled(idOrUrl, enabled) {
        const cfg = load();
        const key = String(idOrUrl || '').trim();
        const ep = cfg.endpoints.find((e) => e.id === key || e.url === key);
        if (!ep) return { ok: false, error: 'endpoint পাওয়া যায়নি' };
        ep.enabled = enabled === true;
        if (!save(cfg)) return { ok: false, error: 'save-failed' };
        return { ok: true, enabled: ep.enabled };
    }

    function listEndpoints() {
        return load().endpoints.map((e) => ({
            id: e.id, url: e.url, events: e.events.slice(), enabled: e.enabled, hasSecret: !!e.secret
        }));
    }

    return {
        filePath,
        getConfig,
        setEnabled,
        addEndpoint,
        removeEndpoint,
        setSecret,
        setEndpointEnabled,
        listEndpoints
    };
}

/**
 * `message.received` payload privacy (Prime's decision 2026-11-30 17:27):
 * default = METADATA ONLY. The only fields that ever leave the bot for
 * this event are chatId / sender / messageId / timestamp — unless the
 * stored config explicitly sets `includeMessageText: true` (owner opt-in).
 * Enforcement lives HERE, in emit(), so no call-site can leak text by
 * accident — including the future main.js upsert hook (M5 W4).
 */
const MESSAGE_RECEIVED_METADATA_FIELDS = Object.freeze(['chatId', 'sender', 'messageId', 'timestamp']);
const MESSAGE_BODY_FIELDS = Object.freeze(['text', 'caption', 'body', 'message', 'content', 'quotedText']);

function buildMessageReceivedPayload(input = {}) {
    return {
        chatId: String(input.chatId || ''),
        sender: String(input.sender || ''),
        messageId: String(input.messageId || ''),
        timestamp: Number(input.timestamp) || Date.now()
    };
}

function sanitizePayload(event, payload, cfg = {}) {
    if (!payload || typeof payload !== 'object') return payload;
    if (event !== 'message.received') return payload;
    if (cfg.includeMessageText === true) return payload;
    const out = {};
    for (const k of Object.keys(payload)) {
        if (MESSAGE_BODY_FIELDS.includes(k)) continue;
        out[k] = payload[k];
    }
    return out;
}

/**
 * ইভেন্ট fan-out — DEFAULT OFF হলে কিছুই পাঠায় না (skipped: 'disabled')।
 * শুধু subscribed endpoint-এ (event বা '*') পাঠায়; সিকোয়েনশিয়াল।
 * কখনো throw নয় — প্রতি endpoint-এর ফল summary-তে থাকে।
 */
async function emit(store, event, payload, opts = {}) {
    if (!store || typeof store.getConfig !== 'function') {
        return { event, delivered: 0, attempted: 0, skipped: 'no-store', results: [] };
    }
    if (!WEBHOOK_EVENTS.includes(event)) {
        return { event, delivered: 0, attempted: 0, skipped: 'unknown-event', results: [] };
    }
    const cfg = store.getConfig();
    if (!cfg.enabled) {
        return { event, delivered: 0, attempted: 0, skipped: 'disabled', results: [] };
    }
    // Privacy gate: `message.received` text is stripped here unless the
    // stored config explicitly opts in (see sanitizePayload above).
    const safePayload = sanitizePayload(event, payload, cfg);
    const targets = cfg.endpoints.filter((e) => e.enabled !== false && (e.events.includes('*') || e.events.includes(event)));
    const results = [];
    for (const ep of targets) {
        const r = await deliver(ep, event, safePayload, {
            maxAttempts: cfg.maxAttempts,
            baseDelayMs: cfg.baseDelayMs,
            policy: cfg.policy,
            timeoutMs: cfg.timeoutMs,
            postFn: opts.postFn
        });
        results.push({ id: ep.id, url: ep.url, ok: r.ok, status: r.status, attempts: r.attempts, error: r.error });
    }
    return {
        event,
        delivered: results.filter((r) => r.ok).length,
        attempted: results.length,
        skipped: null,
        results
    };
}

/**
 * মেগা-ল্যান্ডিং M5 W4 — per-tenant fan-out হেল্পার: sock থেকে tenant বের
 * করে (tenantManager) সেই tenant-এর স্টোরে emit() ডাকে। স্টোর Map-এ
 * ক্যাশ করা (≤32 tenant)। কখনো throw নয় — emit() নিজেই disabled/
 * unknown-event হলে skipped summary দেয়। Call-site শুধু metadata
 * payload পাঠাবে; message.received-এর text emit()-এর sanitizePayload
 * এমনিতেই কেটে দেয় (config-এ includeMessageText: true না থাকলে)।
 */
const _emitStoreCache = new Map();
function emitForTenant(sock, event, payload, opts = {}) {
    return (async () => {
        try {
            const tm = (() => { try { return require('./tenantManager'); } catch { return null; } })();
            let tenantId = 'root';
            let baseDir = null;
            try {
                const id = tm && typeof tm.resolveTenantIdentity === 'function' ? tm.resolveTenantIdentity(sock) : null;
                if (id && id.tenantId) tenantId = id.tenantId;
                if (typeof tm?.getTenantDir === 'function') baseDir = tm.getTenantDir(tenantId);
            } catch {}
            let store = _emitStoreCache.get(tenantId);
            if (!store) {
                store = createWebhookStore({ tenantId, baseDir });
                if (_emitStoreCache.size >= 32) _emitStoreCache.delete(_emitStoreCache.keys().next().value);
                _emitStoreCache.set(tenantId, store);
            }
            return await emit(store, event, payload, opts);
        } catch {
            return { event, delivered: 0, attempted: 0, skipped: 'error', results: [] };
        }
    })();
}

module.exports = {
    WEBHOOK_EVENTS,
    WEBHOOK_FILE,
    MAX_ENDPOINTS,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_BASE_DELAY_MS,
    DEFAULT_TIMEOUT_MS,
    RETRY_POLICIES,
    DEFAULT_WEBHOOK_CONFIG,
    validateEndpointUrl,
    validateEvents,
    signPayload,
    verifySignature,
    buildHeaders,
    computeRetryDelay,
    deliver,
    emit,
    emitForTenant,
    createWebhookStore,
    MESSAGE_RECEIVED_METADATA_FIELDS,
    MESSAGE_BODY_FIELDS,
    buildMessageReceivedPayload,
    sanitizePayload
};
