'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — net guard (v5.5-A §1).
 *
 * The YouTube-facing Node-`http` surface used to be @distube/ytdl-core
 * (miniget → Node https → llhttp, default maxHeaderSize 16KB) — a
 * YouTube watch-page response with many large headers can trip
 * "Parse Error: Header overflow" (HPE_HEADER_OVERFLOW). ytdl-core
 * (and its forks ytdl-core/youtubedl-core) was removed in v6.0 Unit 4;
 * the remaining Node-`http` surface is axios (YouTube Data API, media
 * hosts) + undici fetch (Innertube) — both still read the process-wide
 * ceiling, so the guard stays as defense-in-depth. The crash itself is
 * UNVERIFIED in Railway logs (no workspace evidence), but the fix is
 * cheap and safe regardless, so it ships now.
 *
 * MECHANISM (verified 2026-12-02 on Node 24.22.1 — the first version
 * of this module got it WRONG: it set maxHeaderSize on the Agent):
 *   - Node reads maxHeaderSize ONLY from per-request options
 *     (http.get(url, { maxHeaderSize })) or the process-wide
 *     NODE_OPTIONS="--max-http-header-size=N" default. An http.Agent
 *     STORES maxHeaderSize in agent.options but NEVER applies it —
 *     a 20KB-header response still overflows through the agent.
 *     Axios 1.21 does not forward maxHeaderSize to http.request
 *     either (its adapter builds an allowlisted options object).
 *   - So the ceiling lives in exactly ONE place in production:
 *     NODE_OPTIONS (Dockerfile ENV + package.json "start" + Railway
 *     env). This module's agents provide keepAlive + bounded
 *     maxSockets + socket-inactivity timeout (all real Agent
 *     options), and requestOptions() gives RAW http callers the
 *     per-request ceiling to spread into http.get/http.request.
 *     Axios callers rely on the NODE_OPTIONS default.
 *
 * No new dependency (node:http / node:https only). Agents are
 * singletons — reuse keeps sockets alive across downloads instead of
 * a new TLS handshake per file.
 */

const http = require('node:http');
const https = require('node:https');

// 128KB — 8x Node's 16KB default; YouTube header bursts fit, and a
// genuinely abusive response still fails instead of growing unbounded.
const MAX_HEADER_SIZE = 131072;
const AGENT_TIMEOUT_MS = 30 * 1000; // socket inactivity (not the request budget)
const AGENT_MAX_SOCKETS = 10; // bounded: 256MB RAM, 4 global slots

/**
 * v6.0 Unit 2 — বুট ব্যানারের জন্য কার্যকর maxHeaderSize।
 * NODE_OPTIONS-এর `--max-http-header-size=N` process.execArgv-তে ঢোকে,
 * তাই সেখান থেকেই পড়া হয় (env NODE_OPTIONS ফলব্যাক); কিছু না থাকলে
 * Node-র ডিফল্ট 16384। Pure function — টেস্টে execArgv/env ইনজেক্ট করা যায়।
 * Returns { value, source } — source: 'execArgv' | 'env' | 'default'।
 */
function getEffectiveMaxHeaderSize(execArgv = process.execArgv, envNodeOptions = process.env.NODE_OPTIONS) {
    const fromArg = (Array.isArray(execArgv) ? execArgv : []).join(' ').match(/--max-http-header-size=(\d+)/);
    if (fromArg) return { value: Number(fromArg[1]), source: 'execArgv' };
    const fromEnv = String(envNodeOptions || '').match(/--max-http-header-size=(\d+)/);
    if (fromEnv) return { value: Number(fromEnv[1]), source: 'env' };
    return { value: 16384, source: 'default' };
}

function createAgents({
    keepAlive = true,
    maxSockets = AGENT_MAX_SOCKETS,
    timeoutMs = AGENT_TIMEOUT_MS,
} = {}) {
    // NOTE: maxHeaderSize is deliberately NOT an Agent option — Node
    // ignores it there (verified: a 20KB header still overflows
    // through an Agent built with maxHeaderSize 131072). The ceiling
    // comes from NODE_OPTIONS (process default) or requestOptions()
    // per raw-http call; see the header comment.
    const opts = {
        keepAlive: keepAlive !== false,
        keepAliveMsecs: 10 * 1000,
        maxSockets: Math.max(1, Math.floor(Number(maxSockets) || AGENT_MAX_SOCKETS)),
        timeout: Math.max(1000, Math.floor(Number(timeoutMs) || AGENT_TIMEOUT_MS)),
    };
    return {
        httpAgent: new http.Agent(opts),
        httpsAgent: new https.Agent(opts),
    };
}

// Module-level singletons: every axios call shares them.
const defaultAgents = createAgents();

function getAgents() {
    return defaultAgents;
}

/**
 * requestOptions() — spread into a RAW http.get/http.request call:
 *   http.get(url, { ...netGuard.requestOptions(), agent })
 * This is the ONLY per-call way to raise the ceiling (axios callers
 * cannot use it — axios drops maxHeaderSize — they rely on the
 * process-wide NODE_OPTIONS default instead).
 */
function requestOptions() {
    return { maxHeaderSize: MAX_HEADER_SIZE };
}

/**
 * axiosConfig({ timeoutMs }) — spread into an axios call:
 *   axios.get(url, { ...netGuard.axiosConfig(), responseType: 'stream', ... })
 * The caller's own `timeout` wins when passed after the spread (the
 * agent timeout above is socket-inactivity only). The header ceiling
 * does NOT come from here (axios drops maxHeaderSize) — it comes
 * from the process-wide NODE_OPTIONS default.
 */
function axiosConfig({ timeoutMs } = {}) {
    const cfg = {
        httpAgent: defaultAgents.httpAgent,
        httpsAgent: defaultAgents.httpsAgent,
    };
    if (Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0) {
        cfg.timeout = Math.floor(Number(timeoutMs));
    }
    return cfg;
}

module.exports = {
    MAX_HEADER_SIZE,
    AGENT_TIMEOUT_MS,
    AGENT_MAX_SOCKETS,
    createAgents,
    getAgents,
    requestOptions,
    axiosConfig,
    getEffectiveMaxHeaderSize,
};
