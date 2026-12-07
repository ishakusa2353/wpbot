'use strict';
/**
 * PRIME MONIR • Maya v8.0 U13 — Download Center ম্যানিফেস্ট v2 (বিকল্প A).
 *
 * প্রাইমের সাইটের `/downloads.json` — বটের জন্য মেশিন-রিডেবল আয়না
 * (এরিয়া-৩ নোট `apk-masterpiece/03-download-center-manifest-v2.md`)।
 * URL কোডে হার্ডকোডড — env দিয়ে বদলানো যায় না (§5.1: ভুয়া
 * ম্যানিফেস্টের দিকে ঘুরিয়ে দেওয়া ঠেকাতে)।
 *
 * স্কিমা (§2): manifestVersion === 2, site হোস্ট মিলতে হবে,
 * itemCount === items.length; প্রতি আইটেমে id/name/kind/version/
 * sizeBytes/downloadUrl(https + allowlist-হোস্ট)/category/updatedAt
 * বাধ্যতামূলক; kind enum apk|rom|firmware|tool|recovery|kernel|module।
 * একটি আইটেম বাতিল হলে শুধু সেটাই বাদ; >25% বাতিল হলে পুরো
 * ম্যানিফেস্ট invalid (fail-closed, পুরনো ক্যাশ বহাল)।
 *
 * সিঙ্ক (§4): 6h ক্যাডেন্স + exponential backoff (5m→15m→1h→6h),
 * ETag/304, কনটেন্ট-SHA-256, in-memory ক্যাশ + data/-এ atomic ডিস্ক
 * ফলব্যাক, ম্যানুয়াল refresh (5 মিনিটে 1 বার)।
 *
 * মূল নীতি (§6): ম্যানিফেস্ট-ব্যর্থতা কখনো `.apk` কমান্ডকে ভাঙবে না —
 * tier-0 নীরবে স্কিপ হয়ে পরের tier চলে। এই মডিউল কখনো throw করে না
 * (fetch/match/refresh সব পথে null/false ফেরত)।
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const apkMatch = require('./apkMatch');

const MANIFEST_URL = 'https://prime-web.netlify.app/downloads.json';
const MANIFEST_HOST = 'prime-web.netlify.app';
const HOST_ALLOWLIST = [MANIFEST_HOST];
const MANIFEST_VERSION = 2;
const FETCH_TIMEOUT_MS = 10000;
const FRESH_MS = 6 * 60 * 60 * 1000;
const BACKOFF_MS = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000, FRESH_MS];
const MANUAL_REFRESH_MIN_MS = 5 * 60 * 1000;
const KIND_ENUM = new Set(['apk', 'rom', 'firmware', 'tool', 'recovery', 'kernel', 'module']);

function log(...args) {
    try { console.log('[downloadCenter]', ...args); } catch {}
}

let _dataDir = path.join(__dirname, '..', '..', 'data');
let _mem = null; // { doc, items, fetchedAt, etag, lastModified, hash }
let _nextFetchAt = 0;
let _backoffIdx = 0;
let _lastManualRefreshAt = 0;

function setPathsForTests(dir) {
    _dataDir = String(dir || '');
}
function resetDownloadCenterForTests() {
    _mem = null;
    _nextFetchAt = 0;
    _backoffIdx = 0;
    _lastManualRefreshAt = 0;
    _dataDir = path.join(__dirname, '..', '..', 'data');
}
function _jsonPath() { return path.join(_dataDir, 'downloads.json'); }
function _metaPath() { return path.join(_dataDir, 'downloads.meta.json'); }

function _sha256Hex(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function _isAllowedHttpsUrl(u) {
    if (typeof u !== 'string' || !u) return false;
    let parsed = null;
    try { parsed = new URL(u); } catch { return false; }
    if (parsed.protocol !== 'https:') return false;
    return HOST_ALLOWLIST.includes(parsed.hostname.toLowerCase());
}

function _isSha256(v) {
    return typeof v === 'string' && /^[0-9a-fA-F]{64}$/.test(v);
}

function _validateItem(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = String(raw.id || '').trim();
    const name = String(raw.name || '').trim();
    const kind = String(raw.kind || '').trim();
    const version = String(raw.version || '').trim();
    const sizeBytes = Number(raw.sizeBytes);
    const downloadUrl = String(raw.downloadUrl || '').trim();
    const category = String(raw.category || '').trim();
    const updatedAt = String(raw.updatedAt || '').trim();
    if (!id || !name || !KIND_ENUM.has(kind) || !version) return null;
    if (!Number.isInteger(sizeBytes) || sizeBytes < 0) return null;
    if (!_isAllowedHttpsUrl(downloadUrl)) return null;
    if (!category || !updatedAt) return null;
    const mirrorUrl = raw.mirrorUrl == null ? null : String(raw.mirrorUrl);
    if (mirrorUrl !== null && !_isAllowedHttpsUrl(mirrorUrl)) return null;
    if (raw.sha256 != null && !_isSha256(raw.sha256)) return null;
    if (raw.checksumAlgo != null && String(raw.checksumAlgo) !== 'sha256') return null;
    return {
        id,
        name,
        kind,
        version,
        sizeBytes,
        sizeLabel: String(raw.sizeLabel || ''),
        downloadUrl,
        mirrorUrl,
        category,
        tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
        aliases: Array.isArray(raw.aliases) ? raw.aliases.map(String) : [],
        similar: Array.isArray(raw.similar) ? raw.similar.map(String) : [],
        sha256: raw.sha256 == null ? null : String(raw.sha256),
        minAndroid: raw.minAndroid == null ? null : Number(raw.minAndroid) || null,
        device: raw.device == null ? null : String(raw.device),
        official: raw.official === true,
        updatedAt,
        notes: raw.notes == null ? null : String(raw.notes),
    };
}

/**
 * ম্যানিফেস্ট-ডক যাচাই।
 * ফেরত: { ok:true, items:[...], warnings:[...] } |
 *        { ok:false, items:[], errors:[...] }।
 */
function validateManifest(doc) {
    const errors = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, items: [], errors: ['manifest is not an object'] };
    if (doc.manifestVersion !== MANIFEST_VERSION) {
        return { ok: false, items: [], errors: [`manifestVersion ${doc.manifestVersion} !== ${MANIFEST_VERSION}`] };
    }
    if (typeof doc.site === 'string') {
        try {
            if (new URL(doc.site).hostname.toLowerCase() !== MANIFEST_HOST) {
                return { ok: false, items: [], errors: [`site host mismatch: ${doc.site}`] };
            }
        } catch {
            return { ok: false, items: [], errors: ['site is not a URL'] };
        }
    } else {
        return { ok: false, items: [], errors: ['site missing'] };
    }
    if (!Array.isArray(doc.items)) return { ok: false, items: [], errors: ['items missing'] };
    if (Number(doc.itemCount) !== doc.items.length) {
        return { ok: false, items: [], errors: [`itemCount ${doc.itemCount} !== items.length ${doc.items.length}`] };
    }
    const items = [];
    const seenIds = new Set();
    const warnings = [];
    let invalid = 0;
    for (const raw of doc.items) {
        const item = _validateItem(raw);
        if (!item) { invalid += 1; continue; }
        if (seenIds.has(item.id)) { warnings.push(`duplicate id dropped: ${item.id}`); invalid += 1; continue; }
        seenIds.add(item.id);
        for (const ref of item.similar) {
            if (!doc.items.some((r) => r && r.id === ref)) warnings.push(`similar ref unknown: ${ref} (from ${item.id})`);
        }
        items.push(item);
    }
    if (doc.items.length > 0 && invalid / doc.items.length > 0.25) {
        return { ok: false, items: [], errors: [`too many invalid items: ${invalid}/${doc.items.length}`] };
    }
    return { ok: true, items, warnings };
}

function _loadDisk() {
    try {
        const raw = fs.readFileSync(_jsonPath(), 'utf8');
        const doc = JSON.parse(raw);
        const checked = validateManifest(doc);
        if (!checked.ok) return null;
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(_metaPath(), 'utf8')); } catch {}
        return {
            doc,
            items: checked.items,
            fetchedAt: Number(meta.fetchedAt) || 0,
            etag: typeof meta.etag === 'string' ? meta.etag : '',
            lastModified: typeof meta.lastModified === 'string' ? meta.lastModified : '',
            hash: typeof meta.hash === 'string' ? meta.hash : _sha256Hex(Buffer.from(raw, 'utf8')),
        };
    } catch {
        return null;
    }
}

function _saveDisk(doc, bodyBuf, etag, lastModified) {
    try {
        fs.mkdirSync(_dataDir, { recursive: true });
        const tmp = `${_jsonPath()}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, bodyBuf);
        fs.renameSync(tmp, _jsonPath());
        const meta = {
            fetchedAt: Date.now(),
            etag: etag || '',
            lastModified: lastModified || '',
            manifestVersion: MANIFEST_VERSION,
            itemCount: Array.isArray(doc.items) ? doc.items.length : 0,
            hash: _sha256Hex(bodyBuf),
        };
        const metaTmp = `${_metaPath()}.tmp-${process.pid}`;
        fs.writeFileSync(metaTmp, JSON.stringify(meta));
        fs.renameSync(metaTmp, _metaPath());
        return meta;
    } catch {
        return null;
    }
}

function _noteFailure() {
    _nextFetchAt = Date.now() + BACKOFF_MS[Math.min(_backoffIdx, BACKOFF_MS.length - 1)];
    _backoffIdx = Math.min(_backoffIdx + 1, BACKOFF_MS.length - 1);
}

function _noteSuccess() {
    _backoffIdx = 0;
    _nextFetchAt = Date.now() + FRESH_MS;
}

/**
 * ম্যানিফেস্ট ফেচ (ক্যাডেন্স/backoff/304/হ্যাশ-সহ)।
 * কখনো throw করে না। ফেরত: { ok, reason, items, changed }।
 * httpGet না দিলে lazy axios।
 */
async function fetchManifest({ httpGet } = {}) {
    try {
        if (!_mem) _mem = _loadDisk();
        const now = Date.now();
        if (_mem && now < _nextFetchAt && _mem.fetchedAt > 0) {
            return { ok: true, reason: 'cached', items: _mem.items, changed: false };
        }
        if (!_mem && now < _nextFetchAt) {
            return { ok: false, reason: 'backoff', items: [], changed: false };
        }
        const get = httpGet || require('axios').get;
        const headers = {
            'User-Agent': 'Maya-Bot',
            Accept: 'application/json',
        };
        if (_mem && _mem.etag) headers['If-None-Match'] = _mem.etag;
        if (_mem && _mem.lastModified) headers['If-Modified-Since'] = _mem.lastModified;
        let res;
        try {
            res = await get(MANIFEST_URL, {
                timeout: FETCH_TIMEOUT_MS,
                maxRedirects: 0,
                validateStatus: () => true,
                headers,
                responseType: 'arraybuffer',
            });
        } catch {
            _noteFailure();
            log('fetch failed (network/timeout)');
            return { ok: false, reason: 'network', items: _mem ? _mem.items : [], changed: false };
        }
        const status = Number(res && res.status) || 0;
        // Same-host-মাত্র রিডাইরেক্ট (§5.1) — এক ধাপ, অন্য হোস্টে বাতিল।
        if ([301, 302, 303, 307, 308].includes(status)) {
            const loc = res && res.headers && (res.headers.location || res.headers.Location);
            let target = '';
            try { target = new URL(String(loc || ''), MANIFEST_URL).toString(); } catch { target = ''; }
            if (!target || new URL(target).hostname.toLowerCase() !== MANIFEST_HOST) {
                _noteFailure();
                log('fetch failed (cross-host redirect)');
                return { ok: false, reason: 'redirect', items: _mem ? _mem.items : [], changed: false };
            }
            try {
                res = await get(target, {
                    timeout: FETCH_TIMEOUT_MS,
                    maxRedirects: 0,
                    validateStatus: () => true,
                    headers,
                    responseType: 'arraybuffer',
                });
            } catch {
                _noteFailure();
                return { ok: false, reason: 'network', items: _mem ? _mem.items : [], changed: false };
            }
        }
        const status2 = Number(res && res.status) || 0;
        if (status2 === 304) {
            if (_mem) _mem.fetchedAt = Date.now();
            _noteSuccess();
            log('fetch 304 not-modified');
            return { ok: true, reason: 'not-modified', items: _mem ? _mem.items : [], changed: false };
        }
        if (status2 === 404) {
            _noteFailure();
            log('fetch 404 (manifest not published yet)');
            return { ok: false, reason: 'not-found', items: _mem ? _mem.items : [], changed: false };
        }
        if (status2 !== 200) {
            _noteFailure();
            log(`fetch failed (http ${status2})`);
            return { ok: false, reason: `http-${status2}`, items: _mem ? _mem.items : [], changed: false };
        }
        const bodyBuf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(String(res.data ?? ''), 'utf8');
        let doc = null;
        try { doc = JSON.parse(bodyBuf.toString('utf8')); } catch {
            _noteFailure();
            log('fetch failed (invalid JSON)');
            return { ok: false, reason: 'invalid-json', items: _mem ? _mem.items : [], changed: false };
        }
        const checked = validateManifest(doc);
        if (!checked.ok) {
            _noteFailure();
            log(`fetch failed (schema: ${checked.errors.join('; ')})`);
            return { ok: false, reason: 'schema', items: _mem ? _mem.items : [], changed: false };
        }
        const hash = _sha256Hex(bodyBuf);
        const etag = (res.headers && (res.headers.etag || res.headers.ETag)) || '';
        const lastModified = (res.headers && (res.headers['last-modified'] || res.headers['Last-Modified'])) || '';
        const changed = !_mem || _mem.hash !== hash || _mem.doc.generatedAt !== doc.generatedAt;
        const meta = _saveDisk(doc, bodyBuf, etag, lastModified);
        _mem = {
            doc,
            items: checked.items,
            fetchedAt: Date.now(),
            etag,
            lastModified,
            hash,
        };
        if (meta) _mem.fetchedAt = meta.fetchedAt;
        _noteSuccess();
        log(`fetch ok items=${checked.items.length} changed=${changed}`);
        return { ok: true, reason: 'fresh', items: checked.items, changed };
    } catch {
        _noteFailure();
        return { ok: false, reason: 'error', items: _mem ? _mem.items : [], changed: false };
    }
}

/** আইটেম-স্কোর: নাম / alias / tag — সর্বোচ্চটিই নেওয়া হয়। */
function _itemScore(query, item) {
    let best = apkMatch.nameScore(query, item.name);
    for (const a of item.aliases || []) best = Math.max(best, apkMatch.nameScore(query, a));
    for (const t of item.tags || []) {
        const s = apkMatch.nameScore(query, t);
        if (s >= 75) best = Math.max(best, 70);
    }
    return best;
}

/**
 * tier-0 ম্যাচ: ম্যানিফেস্টে কোয়েরি মিললে সেরা আইটেম, না মিললে null।
 * ম্যানিফেস্ট না থাকলে / ফেচ ব্যর্থ হলে নীরবে null (পরের tier চলে)।
 */
async function matchDownloadCenter(query, { httpGet } = {}) {
    try {
        const r = await fetchManifest({ httpGet });
        const items = (r && r.items) || (_mem ? _mem.items : []) || [];
        if (!items.length) return null;
        const scored = items
            .map((item) => ({ item, score: _itemScore(query, item) }))
            .sort((a, b) => b.score - a.score);
        const top = scored[0];
        if (!top || top.score < apkMatch.AUTO_SEND_MIN_SCORE) return null;
        log(`match query="${query}" id=${top.item.id} score=${top.score}`);
        const it = top.item;
        return {
            source: 'download-center',
            name: it.name,
            package: '',
            version: it.version,
            size: it.sizeBytes,
            sizeLabel: it.sizeLabel,
            downloads: 0,
            rating: '',
            developer: 'Ishak Ai',
            uploader: 'Ishak Ai',
            kind: it.kind,
            official: it.official,
            device: it.device,
            notes: it.notes,
            minAndroid: it.minAndroid,
            mirrorUrl: it.mirrorUrl,
            minSdk: it.minAndroid ? String(it.minAndroid) : '',
            sha256: it.sha256,
            // kind apk ছাড়া আর কিছু ফাইল হিসেবে যায় না — শুধু লিংক-কার্ড।
            url: it.kind === 'apk' ? it.downloadUrl : null,
            pageUrl: it.downloadUrl,
            manifestId: it.id,
        };
    } catch {
        return null;
    }
}

/** ম্যানুয়াল refresh (`.apk refresh`) — 5 মিনিটে 1 বার। */
async function refreshDownloadCenter({ httpGet } = {}) {
    const now = Date.now();
    if (now - _lastManualRefreshAt < MANUAL_REFRESH_MIN_MS) {
        return { ok: false, reason: 'rate-limited', items: _mem ? _mem.items : [], changed: false };
    }
    _lastManualRefreshAt = now;
    _nextFetchAt = 0; // জোর করে ফেচ
    const r = await fetchManifest({ httpGet });
    return { ok: r.ok, reason: r.reason, items: r.items || [], changed: !!r.changed };
}

module.exports = {
    MANIFEST_URL,
    MANIFEST_HOST,
    HOST_ALLOWLIST,
    MANIFEST_VERSION,
    FRESH_MS,
    BACKOFF_MS,
    MANUAL_REFRESH_MIN_MS,
    validateManifest,
    fetchManifest,
    matchDownloadCenter,
    refreshDownloadCenter,
    setPathsForTests,
    resetDownloadCenterForTests,
    _internals: { _itemScore, _isAllowedHttpsUrl, _validateItem },
};
