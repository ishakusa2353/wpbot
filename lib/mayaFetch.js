'use strict';
/**
 * Maya M4 — shared fetch helper (lib/mayaFetch.js)।
 * XLICON-এর node-fetch/axios নির্ভরতা ছাড়াই Node 20+/24-এর built-in global fetch
 * ব্যবহার করে — তাই কোনো নতুন npm প্যাকেজ লাগে না, আর টেস্টে globalThis.fetch
 * স্টাব করে নেটওয়ার্ক ছাড়াই যাচাই করা যায়।
 * fetch সবসময় কল-সময়ে globalThis থেকে নেওয়া হয় (require-সময়ে ক্যাশ নয়),
 * যাতে টেস্ট স্টাব কাজ করে। AbortController দিয়ে টাইমআউট (ডিফল্ট 15s)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const DEFAULT_TIMEOUT_MS = 15000;

function getFetch() {
    return typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const fn = getFetch();
    if (!fn) throw new Error('fetch উপলব্ধ নেই');
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs || DEFAULT_TIMEOUT_MS);
    try {
        return await fn(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
    } finally {
        clearTimeout(timer);
    }
}

async function fetchJson(url, options, timeoutMs) {
    const res = await fetchWithTimeout(url, options, timeoutMs);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
}

async function fetchBuffer(url, options, timeoutMs) {
    const res = await fetchWithTimeout(url, options, timeoutMs);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
}

async function fetchText(url, options, timeoutMs) {
    const res = await fetchWithTimeout(url, options, timeoutMs);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
}

module.exports = { fetchJson, fetchBuffer, fetchText, getFetch, DEFAULT_TIMEOUT_MS };
