/**
 * PRIME MONIR • Maya v2.2 ULTRA — Unbreakable 6-Layer Shadow-Intercept View-Once Disk Vault
 * Master Tricks Applied:
 *  1. Instant Zero-RAM Stream-to-Disk Capture + 3x CDN-Propagation Jitter Retry (0s -> 1.8s -> 5s)
 *  2. Expired-URL DirectPath Rescue (Strips Dead Token URL & Rebuilds From mmg directPath)
 *  3. 16-Byte Magic-Header Integrity Validator (Rejects Corrupt Decryption / HTML Error Pages)
 *  4. Explicit Stream Destruction on Timeout/Oversize (Zero Background Socket/RAM Leak on 256MB)
 *  5. Write-Through Disk Caching (Live-Recovered Files Instantly Persist to Vault)
 *  6. Stripped-Stub Reverse Lookup + Multi-Item History (.vv last 1..6 / .vv list) + DM-Only Auto-Forward
 * RAM Profile: 256MB-294MB Cloud Safe (0MB File Heap Streaming) | Zero Circular Imports
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const baileys = (() => {
    try { return require('@whiskeysockets/baileys'); } catch {
        try { return require('baileys'); } catch { return {}; }
    }
})();

const { downloadContentFromMessage, downloadMediaMessage } = baileys;

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

function getMayaCoreLazy() {
    try {
        const p = require.resolve('./mayaCore');
        return require.cache[p]?.exports || require('./mayaCore');
    } catch {
        return {};
    }
}

// ==================================================
// ১. ২৫৬MB RAM ও ডিস্ক কোটা কনফিগারেশন
// ==================================================
const VAULT_DIR = path.join(process.cwd(), 'data', 'vv_vault');
const INDEX_FILE = path.join(VAULT_DIR, 'vault_index.json');
const CONFIG_FILE = path.join(VAULT_DIR, 'vault_config.json');

const MAX_VAULT_ENTRIES = 32;
const MAX_VAULT_DISK_BYTES = 65 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 14 * 1024 * 1024;
const VAULT_TTL_MS = 12 * 60 * 60 * 1000;
const DL_TIMEOUT_MS = 22000;
const STREAM_SEND_THRESHOLD_BYTES = 2.5 * 1024 * 1024;
const RETRY_DELAYS_MS = [1800, 5000];

const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'ptvMessage'];
const BUFFER_FIELDS = ['mediaKey', 'fileEncSha256', 'fileSha256', 'scansSidecar', 'midQualityFileSha256', 'jpegThumbnail'];
const IS_CI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';

const SILENT_LOGGER = {
    info() {}, error() {}, warn() {}, debug() {}, trace() {},
    child() { return SILENT_LOGGER; }
};

if (!(global.__MAYA_VV_VAULT__ instanceof Map)) {
    global.__MAYA_VV_VAULT__ = new Map();
}

const vaultIndex = new Map();       // msgId -> entry
const chatLatestIndex = new Map();  // chatId -> [msgId, ...] (max 8 per chat)
const captureQueue = [];
const inFlightCapture = new Set();
const autoForwardedIds = new Set();

let isProcessingQueue = false;
let saveIndexTimer = null;

let vaultConfig = {
    autoForward: false,
    autoForwardGroups: true,
    captureEnabled: true
};

const vaultMetrics = {
    capturedDisk: 0,
    diskHits: 0,
    liveFallbacks: 0,
    directPathRescues: 0,
    stubReverseHits: 0,
    autoForwarded: 0,
    captureRetries: 0,
    captureErrors: 0
};

// ==================================================
// ২. র‍্যাম, ফাইল ও অ্যাটমিক পার্সিস্টেন্স হেল্পার
// ==================================================
function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getCaptureRamGuardMb() {
    try {
        const eff = systemOptimizer?.getEffectiveRamLimits?.();
        if (eff?.criticalLimitMb) return Math.max(230, eff.criticalLimitMb - 8);
    } catch {}
    return Math.max(228, (Number(settings?.maya?.optimizer?.ramCriticalLimitMb) || 242) - 8);
}

function formatBytes(bytes = 0) {
    const n = Number(bytes || 0);
    if (!n || n < 1024) return `${n || 0} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAgoBn(ts = 0) {
    const diffSec = Math.max(1, Math.floor((Date.now() - Number(ts || 0)) / 1000));
    if (diffSec < 60) return `${diffSec} সে. আগে`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins} মি. আগে`;
    return `${Math.floor(mins / 60)} ঘ. আগে`;
}

function ensureVaultDir() {
    if (IS_CI) return;
    try { fs.mkdirSync(VAULT_DIR, { recursive: true }); } catch {}
}

function atomicWriteJson(filePath, data) {
    if (IS_CI) return false;
    ensureVaultDir();
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

function safeFileId(msgId = '') {
    return crypto.createHash('sha1').update(String(msgId || Date.now())).digest('hex').slice(0, 18);
}

function extForKind(kind = 'image', mimetype = '') {
    const mt = String(mimetype || '').toLowerCase();
    if (kind === 'image') return mt.includes('png') ? '.png' : mt.includes('webp') ? '.webp' : '.jpg';
    if (kind === 'video') return '.mp4';
    if (mt.includes('mp4') || mt.includes('m4a') || mt.includes('aac')) return '.m4a';
    return mt.includes('mpeg') || mt.includes('mp3') ? '.mp3' : '.ogg';
}

function withTimeout(promise, ms = DL_TIMEOUT_MS, label = 'vv_timeout') {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function stripDevice(jid = '') {
    return String(jid || '').trim().toLowerCase().replace(/:\d+@/, '@');
}

// ==================================================
// ৩. ১৬-বাইট ম্যাজিক-হেডার ইন্টিগ্রিটি ভ্যালিডেটর (জিরো করাপ্ট ফাইল)
// ==================================================
function readHead16(input) {
    if (Buffer.isBuffer(input)) return input.subarray(0, 16);
    if (typeof input === 'string' && fs.existsSync(input)) {
        let fd = null;
        try {
            const buf = Buffer.alloc(16);
            fd = fs.openSync(input, 'r');
            const n = fs.readSync(fd, buf, 0, 16, 0);
            return buf.subarray(0, n);
        } catch {
            return null;
        } finally {
            if (fd !== null) { try { fs.closeSync(fd); } catch {} }
        }
    }
    return null;
}

function isValidMediaHeader(bufOrPath, kind = 'image') {
    const h = readHead16(bufOrPath);
    if (!h || h.length < 8) return false;

    const ascii = h.toString('ascii', 0, Math.min(12, h.length)).trimStart();
    if (/^(?:<!doc|<html|<\?xml|\{"err)/i.test(ascii)) return false;

    if (kind === 'image') {
        const isJpg = h[0] === 0xFF && h[1] === 0xD8 && h[2] === 0xFF;
        const isPng = h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4E && h[3] === 0x47;
        const isWebp = h.toString('ascii', 0, 4) === 'RIFF' && h.toString('ascii', 8, 12) === 'WEBP';
        const isGif = h.toString('ascii', 0, 4) === 'GIF8';
        const isHeif = h.toString('ascii', 4, 8) === 'ftyp';
        return isJpg || isPng || isWebp || isGif || isHeif;
    }

    if (kind === 'video') {
        const isMp4 = h.toString('ascii', 4, 8) === 'ftyp';
        const isMkvWebm = h[0] === 0x1A && h[1] === 0x45 && h[2] === 0xDF && h[3] === 0xA3;
        const isAvi = h.toString('ascii', 0, 4) === 'RIFF';
        return isMp4 || isMkvWebm || isAvi;
    }

    // audio
    const isOgg = h.toString('ascii', 0, 4) === 'OggS';
    const isId3 = h.toString('ascii', 0, 3) === 'ID3';
    const isMp3Sync = h[0] === 0xFF && (h[1] & 0xE0) === 0xE0;
    const isM4a = h.toString('ascii', 4, 8) === 'ftyp';
    const isWav = h.toString('ascii', 0, 4) === 'RIFF';
    const isFlac = h.toString('ascii', 0, 4) === 'fLaC';
    const isAmr = h.toString('ascii', 0, 5) === '#!AMR';
    return isOgg || isId3 || isMp3Sync || isM4a || isWav || isFlac || isAmr;
}

// ==================================================
// ৪. ক্রিপ্টো Buffer সিরিয়ালাইজার ও রিহাইড্রেটর
// ==================================================
function toBufferSafe(val) {
    if (!val) return null;
    if (Buffer.isBuffer(val)) return val;
    if (val instanceof Uint8Array || ArrayBuffer.isView(val)) {
        return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
    }
    if (typeof val === 'string') {
        if (val.startsWith('__b64__:')) return Buffer.from(val.slice(8), 'base64');
        if (/^[A-Za-z0-9+/=]{16,}$/.test(val.trim())) {
            try { return Buffer.from(val.trim(), 'base64'); } catch {}
        }
        return null;
    }
    if (typeof val === 'object') {
        if (val.type === 'Buffer' && Array.isArray(val.data)) return Buffer.from(val.data);
        if (Array.isArray(val)) return Buffer.from(val);
        const keys = Object.keys(val);
        if (keys.length >= 8 && keys.every((k) => /^\d+$/.test(k))) {
            const arr = new Uint8Array(keys.length);
            for (let i = 0; i < keys.length; i++) arr[i] = Number(val[i] || 0);
            return Buffer.from(arr);
        }
    }
    return null;
}

function serializeMediaNode(node = {}) {
    if (!node || typeof node !== 'object') return null;
    const out = {
        url: node.url || '',
        directPath: node.directPath || '',
        mimetype: node.mimetype || '',
        caption: typeof node.caption === 'string' ? node.caption.slice(0, 600) : '',
        fileLength: Number(node.fileLength?.low ?? node.fileLength ?? 0) || 0,
        seconds: Number(node.seconds || 0) || 0,
        ptt: Boolean(node.ptt),
        viewOnce: Boolean(node.viewOnce),
        mediaKeyTimestamp: Number(node.mediaKeyTimestamp?.low ?? node.mediaKeyTimestamp ?? 0) || 0
    };
    for (const f of BUFFER_FIELDS) {
        if (f === 'jpegThumbnail') continue;
        const buf = toBufferSafe(node[f]);
        if (buf && buf.length) out[f] = `__b64__:${buf.toString('base64')}`;
    }
    return out;
}

function rehydrateMediaNode(node = {}) {
    if (!node || typeof node !== 'object') return null;
    const out = { ...node };
    for (const f of BUFFER_FIELDS) {
        if (out[f] !== undefined && out[f] !== null) {
            const buf = toBufferSafe(out[f]);
            if (buf && buf.length) out[f] = buf;
            else delete out[f];
        }
    }
    return out;
}

function hasDecryptionKeys(node) {
    if (!node || typeof node !== 'object') return false;
    return Boolean(toBufferSafe(node.mediaKey) && (node.directPath || node.url));
}

// ==================================================
// ৫. ৮-স্তরের ডিপ View-Once আনর‍্যাপার (সব আধুনিক Baileys ফরম্যাট)
// ==================================================
function unwrapMessageDeep(msgObj) {
    let cur = msgObj || {};
    let isViewOnceWrapped = false;

    for (let depth = 0; depth < 8; depth++) {
        if (!cur || typeof cur !== 'object') break;
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.deviceSentMessage?.message) { cur = cur.deviceSentMessage.message; continue; }
        if (cur.associatedChildMessage?.message) { cur = cur.associatedChildMessage.message; continue; }
        if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
        if (cur.editedMessage?.message) { cur = cur.editedMessage.message; continue; }
        if (cur.viewOnceMessageV2Extension?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessageV2Extension.message; continue; }
        if (cur.viewOnceMessageV2?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessageV2.message; continue; }
        if (cur.viewOnceMessage?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessage.message; continue; }
        break;
    }

    return { inner: cur, isViewOnceWrapped };
}

function extractContextInfo(message) {
    const { inner } = unwrapMessageDeep(message?.message);
    if (!inner || typeof inner !== 'object') return null;
    for (const key of Object.keys(inner)) {
        const node = inner[key];
        if (node && typeof node === 'object' && node.contextInfo && (node.contextInfo.quotedMessage || node.contextInfo.stanzaId)) {
            return node.contextInfo;
        }
    }
    return null;
}

function extractViewOncePayload(msgObj, { allowNormalMedia = false } = {}) {
    if (!msgObj || typeof msgObj !== 'object') return null;
    const { inner, isViewOnceWrapped } = unwrapMessageDeep(msgObj);
    if (!inner || typeof inner !== 'object') return null;

    for (const mtype of MEDIA_KEYS) {
        const rawNode = inner[mtype];
        if (!rawNode || typeof rawNode !== 'object') continue;
        const flagged = Boolean(isViewOnceWrapped || rawNode.viewOnce || msgObj.viewOnce);
        if (!flagged && !allowNormalMedia) continue;

        const kind = mtype === 'imageMessage'
            ? 'image'
            : (mtype === 'videoMessage' || mtype === 'ptvMessage')
                ? 'video'
                : 'audio';

        return {
            mtype,
            kind,
            node: rehydrateMediaNode(rawNode),
            isViewOnce: flagged
        };
    }
    return null;
}

function isStrippedViewOnceStub(quotedMessage) {
    if (!quotedMessage || typeof quotedMessage !== 'object') return false;
    const { inner, isViewOnceWrapped } = unwrapMessageDeep(quotedMessage);
    if (isViewOnceWrapped || quotedMessage.viewOnce) return true;
    for (const mtype of MEDIA_KEYS) {
        if (inner?.[mtype]?.viewOnce) return true;
    }
    return false;
}

// ==================================================
// ৬. পার্সিস্টেন্ট ভল্ট ইনডেক্স, কোটা প্রুনার ও রাইট-থ্রু ক্যাশার
// ==================================================
function indexChatLatest(chatId, msgId) {
    if (!chatId || !msgId) return;
    const list = (chatLatestIndex.get(chatId) || []).filter((id) => id !== msgId);
    list.push(msgId);
    if (list.length > 8) list.splice(0, list.length - 8);
    chatLatestIndex.set(chatId, list);
}

function syncGlobalVaultMirror(entry) {
    if (!entry?.msgId) return;
    global.__MAYA_VV_VAULT__.set(entry.msgId, {
        key: entry.key,
        message: entry.mtype && entry.serializedNode ? { [entry.mtype]: entry.serializedNode } : null,
        filePath: entry.filePath || '',
        kind: entry.kind,
        ts: entry.ts
    });
    while (global.__MAYA_VV_VAULT__.size > MAX_VAULT_ENTRIES + 10) {
        global.__MAYA_VV_VAULT__.delete(global.__MAYA_VV_VAULT__.keys().next().value);
    }
}

function scheduleIndexSave() {
    if (IS_CI) return;
    if (saveIndexTimer) clearTimeout(saveIndexTimer);
    saveIndexTimer = setTimeout(() => {
        saveIndexTimer = null;
        flushVaultIndex();
    }, 1500);
    if (saveIndexTimer.unref) saveIndexTimer.unref();
}

function flushVaultIndex() {
    if (IS_CI) return;
    if (saveIndexTimer) { clearTimeout(saveIndexTimer); saveIndexTimer = null; }
    const arr = Array.from(vaultIndex.values()).slice(-MAX_VAULT_ENTRIES);
    atomicWriteJson(INDEX_FILE, arr);
}

function loadVaultState() {
    try {
        if (fs.existsSync(CONFIG_FILE)) {
            const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
            if (c && typeof c === 'object') {
                vaultConfig = {
                    autoForward: Boolean(c.autoForward),
                    autoForwardGroups: c.autoForwardGroups !== false,
                    captureEnabled: c.captureEnabled !== false
                };
            }
        }
    } catch {}

    try {
        if (fs.existsSync(INDEX_FILE)) {
            const arr = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
            if (Array.isArray(arr)) {
                const now = Date.now();
                for (const entry of arr) {
                    if (!entry?.msgId || !entry.ts) continue;
                    if ((now - entry.ts) > VAULT_TTL_MS) {
                        if (entry.filePath) { try { fs.unlinkSync(entry.filePath); } catch {} }
                        continue;
                    }
                    if (entry.filePath && (!fs.existsSync(entry.filePath) || !isValidMediaHeader(entry.filePath, entry.kind))) {
                        try { if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath); } catch {}
                        entry.filePath = '';
                        entry.sizeBytes = 0;
                    }
                    vaultIndex.set(entry.msgId, entry);
                    indexChatLatest(entry.chatId, entry.msgId);
                    syncGlobalVaultMirror(entry);
                }
            }
        }
    } catch {}
    pruneVaultQuota();
}

function saveVaultConfig() {
    atomicWriteJson(CONFIG_FILE, vaultConfig);
}

function removeVaultEntry(msgId) {
    const entry = vaultIndex.get(msgId);
    if (!entry) return;
    if (entry.filePath) {
        try { if (fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath); } catch {}
    }
    vaultIndex.delete(msgId);
    global.__MAYA_VV_VAULT__.delete(msgId);
    const list = chatLatestIndex.get(entry.chatId);
    if (list) {
        const next = list.filter((id) => id !== msgId);
        if (next.length) chatLatestIndex.set(entry.chatId, next);
        else chatLatestIndex.delete(entry.chatId);
    }
}

function pruneVaultQuota(aggressive = false) {
    const now = Date.now();
    const maxEntries = aggressive ? Math.min(12, MAX_VAULT_ENTRIES) : MAX_VAULT_ENTRIES;
    const maxBytes = aggressive ? Math.round(MAX_VAULT_DISK_BYTES * 0.45) : MAX_VAULT_DISK_BYTES;

    let changed = false;
    for (const [id, entry] of Array.from(vaultIndex.entries())) {
        if (!entry || (now - entry.ts) > VAULT_TTL_MS) {
            removeVaultEntry(id);
            changed = true;
        }
    }

    const sorted = Array.from(vaultIndex.values()).sort((a, b) => a.ts - b.ts);
    let totalBytes = sorted.reduce((sum, e) => sum + (Number(e.sizeBytes) || 0), 0);

    for (const entry of sorted) {
        if (vaultIndex.size <= maxEntries && totalBytes <= maxBytes) break;
        totalBytes -= (Number(entry.sizeBytes) || 0);
        removeVaultEntry(entry.msgId);
        changed = true;
    }

    if (!IS_CI && fs.existsSync(VAULT_DIR)) {
        try {
            const validFiles = new Set(
                Array.from(vaultIndex.values()).map((e) => e.filePath ? path.basename(e.filePath) : '').filter(Boolean)
            );
            for (const f of fs.readdirSync(VAULT_DIR)) {
                if (f === 'vault_index.json' || f === 'vault_config.json' || f.includes('.tmp-')) continue;
                if (!validFiles.has(f)) {
                    try { fs.unlinkSync(path.join(VAULT_DIR, f)); } catch {}
                }
            }
        } catch {}
    }

    if (changed) scheduleIndexSave();
}

function persistBufferWriteThrough(meta, buf) {
    if (IS_CI || !Buffer.isBuffer(buf) || buf.length < 120 || buf.length > MAX_SINGLE_FILE_BYTES) return '';
    if (!isValidMediaHeader(buf, meta.kind)) return '';
    try {
        ensureVaultDir();
        const msgId = meta.msgId || `rec_${Date.now()}`;
        const destPath = path.join(VAULT_DIR, `${safeFileId(msgId)}${extForKind(meta.kind, meta.mimetype)}`);
        const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmpPath, buf);
        fs.renameSync(tmpPath, destPath);

        const existing = vaultIndex.get(msgId) || {};
        const updated = {
            ...existing,
            msgId,
            chatId: meta.chatId || existing.chatId || '',
            senderJid: meta.senderJid || existing.senderJid || '',
            pushName: existing.pushName || '',
            fromMe: Boolean(existing.fromMe),
            key: existing.key || { remoteJid: meta.chatId || '', id: msgId, fromMe: false },
            mtype: meta.mtype || existing.mtype || 'imageMessage',
            kind: meta.kind || existing.kind || 'image',
            mimetype: meta.mimetype || existing.mimetype || '',
            caption: meta.caption || existing.caption || '',
            ptt: Boolean(meta.ptt),
            filePath: destPath,
            sizeBytes: buf.length,
            capturedAt: Date.now(),
            ts: existing.ts || Date.now()
        };
        vaultIndex.set(msgId, updated);
        if (updated.chatId) indexChatLatest(updated.chatId, msgId);
        syncGlobalVaultMirror(updated);
        pruneVaultQuota(false);
        scheduleIndexSave();
        return destPath;
    } catch {
        return '';
    }
}

loadVaultState();
process.on('beforeExit', flushVaultIndex);

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('viewOnceVault', (reason) => {
        pruneVaultQuota(reason === 'critical');
        if (autoForwardedIds.size > 60) autoForwardedIds.clear();
    });
}

// ==================================================
// ৭. জিরো-লিক স্ট্রিম-টু-ডিস্ক, DirectPath রেসকিউ ও ৩-ধাপের রিট্রাই কিউ
// ==================================================
async function writeEncryptedNodeOnce(node, kind, destPath) {
    if (typeof downloadContentFromMessage !== 'function') {
        throw new Error('downloadContentFromMessage unavailable');
    }
    ensureVaultDir();
    const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    let stream = null;
    let ws = null;

    try {
        stream = await withTimeout(downloadContentFromMessage(node, kind), 12000, 'vv_stream_open_timeout');
        ws = fs.createWriteStream(tmpPath);

        let totalBytes = 0;
        await withTimeout((async () => {
            for await (const chunk of stream) {
                totalBytes += chunk.length;
                if (totalBytes > MAX_SINGLE_FILE_BYTES) {
                    throw new Error(`File exceeds ${formatBytes(MAX_SINGLE_FILE_BYTES)} cap`);
                }
                if (!ws.write(chunk)) {
                    await new Promise((resolve, reject) => {
                        ws.once('drain', resolve);
                        ws.once('error', reject);
                    });
                }
            }
            await new Promise((resolve, reject) => {
                ws.end();
                ws.once('finish', resolve);
                ws.once('error', reject);
            });
        })(), DL_TIMEOUT_MS, 'vv_stream_write_timeout');

        if (totalBytes < 120 || !isValidMediaHeader(tmpPath, kind)) {
            throw new Error('Corrupt decrypted media header');
        }
        fs.renameSync(tmpPath, destPath);
        return totalBytes;
    } catch (err) {
        try { stream?.destroy?.(); } catch {}
        try { ws?.destroy?.(); } catch {}
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        throw err;
    }
}

async function streamDecryptToDisk(node, kind, destPath) {
    try {
        return await writeEncryptedNodeOnce(node, kind, destPath);
    } catch (firstErr) {
        // ট্রিক: url টোকেন এক্সপায়ার্ড হলে url মুছে শুধু directPath দিয়ে mmg.whatsapp.net থেকে পুনরায় ডাউনলোড
        if (node?.url && node?.directPath && !/exceeds .* cap/i.test(String(firstErr?.message || ''))) {
            const directOnly = { ...node };
            delete directOnly.url;
            const bytes = await writeEncryptedNodeOnce(directOnly, kind, destPath);
            vaultMetrics.directPathRescues += 1;
            return bytes;
        }
        throw firstErr;
    }
}

async function fallbackReuploadToDisk(sock, key, mtype, node, kind, destPath) {
    if (typeof downloadMediaMessage !== 'function') throw new Error('downloadMediaMessage unavailable');
    const wrappedVariants = [
        { key, message: { [mtype]: node } },
        { key, message: { viewOnceMessageV2: { message: { [mtype]: node } } } }
    ];

    let lastErr = null;
    for (const fakeMsg of wrappedVariants) {
        try {
            const buf = await withTimeout(
                downloadMediaMessage(
                    fakeMsg,
                    'buffer',
                    {},
                    { logger: SILENT_LOGGER, reuploadRequest: sock?.updateMediaMessage }
                ),
                DL_TIMEOUT_MS,
                'vv_reupload_timeout'
            );
            if (Buffer.isBuffer(buf) && buf.length >= 120 && buf.length <= MAX_SINGLE_FILE_BYTES && isValidMediaHeader(buf, kind)) {
                ensureVaultDir();
                const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
                fs.writeFileSync(tmpPath, buf);
                fs.renameSync(tmpPath, destPath);
                return buf.length;
            }
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error('Reupload recovery failed');
}

function getOwnerSelfDmJid(sock) {
    const mc = getMayaCoreLazy();
    if (typeof mc?.getOwnerJid === 'function') {
        const j = mc.getOwnerJid(sock);
        if (j && !j.endsWith('@g.us')) return j;
    }
    const rootPhone = String(settings.rootSuperOwner || settings.ownerNumber || '').replace(/\D/g, '');
    if (rootPhone) return `${rootPhone}@s.whatsapp.net`;
    const botPhone = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    return botPhone ? `${botPhone}@s.whatsapp.net` : '';
}

async function autoForwardEntryToOwner(sock, entry) {
    if (!vaultConfig.autoForward || !sock?.user || !entry?.filePath) return;
    if (entry.fromMe || autoForwardedIds.has(entry.msgId)) return;
    const isGroup = String(entry.chatId || '').endsWith('@g.us');
    if (isGroup && !vaultConfig.autoForwardGroups) return;

    const ownerJid = getOwnerSelfDmJid(sock);
    if (!ownerJid || ownerJid === entry.chatId) return;

    autoForwardedIds.add(entry.msgId);
    if (autoForwardedIds.size > 100) autoForwardedIds.delete(autoForwardedIds.values().next().value);

    try {
        const mc = getMayaCoreLazy();
        const senderNum = typeof mc?.resolvePhone === 'function'
            ? (mc.resolvePhone(entry.senderJid) || entry.senderJid.split('@')[0])
            : String(entry.senderJid || 'Unknown').split('@')[0];

        const typeBadge = entry.kind === 'image' ? '🖼️ IMAGE' : entry.kind === 'video' ? '🎬 VIDEO' : '🎙️ VOICE';
        const caption = [
            '╭─◈ 🕵️ *AUTO-SAVED VIEW-ONCE*',
            `│ ✦ *টাইপ:* \`${typeBadge}\` | *সাইজ:* \`${formatBytes(entry.sizeBytes)}\``,
            `│ ✦ *প্রেরক:* ${entry.pushName ? `${entry.pushName} ` : ''}(\`${senderNum}\`)`,
            `│ ✦ *স্থান:* ${isGroup ? 'গ্রুপ চ্যাট' : 'প্রাইভেট ইনবক্স'}`,
            ...(entry.caption ? [`│ ✦ *ক্যাপশন:* _${entry.caption.slice(0, 260)}_`] : []),
            '╰───────────────────◈'
        ].join('\n');

        await sendUnlockedMedia(sock, ownerJid, {
            filePath: entry.filePath,
            kind: entry.kind,
            mimetype: entry.mimetype,
            ptt: entry.ptt,
            sizeBytes: entry.sizeBytes,
            caption
        });
        vaultMetrics.autoForwarded += 1;
    } catch (err) {
        console.warn('[VV-VAULT] Auto-forward skipped:', err?.message || 'err');
    }
}

async function processCaptureQueue() {
    if (isProcessingQueue) return;
    isProcessingQueue = true;

    try {
        while (captureQueue.length > 0) {
            const job = captureQueue.shift();
            if (!job) continue;

            const { sock, entry, liveNode, attempt = 0 } = job;
            let scheduledRetry = false;

            try {
                if (getRssMb() >= getCaptureRamGuardMb()) continue;
                const declaredLen = Number(liveNode?.fileLength?.low ?? liveNode?.fileLength ?? 0);
                if (declaredLen > MAX_SINGLE_FILE_BYTES) continue;

                const destPath = path.join(
                    VAULT_DIR,
                    `${safeFileId(entry.msgId)}${extForKind(entry.kind, entry.mimetype)}`
                );

                let bytes = 0;
                try {
                    bytes = await streamDecryptToDisk(liveNode, entry.kind, destPath);
                } catch {
                    bytes = await fallbackReuploadToDisk(sock, entry.key, entry.mtype, liveNode, entry.kind, destPath);
                }

                if (bytes > 100 && fs.existsSync(destPath)) {
                    entry.filePath = destPath;
                    entry.sizeBytes = bytes;
                    entry.capturedAt = Date.now();
                    vaultIndex.set(entry.msgId, entry);
                    syncGlobalVaultMirror(entry);
                    vaultMetrics.capturedDisk += 1;
                    pruneVaultQuota(false);
                    scheduleIndexSave();
                    console.log(`[VV-VAULT] Captured ${entry.kind} (${formatBytes(bytes)}) -> disk`);

                    if (vaultConfig.autoForward) {
                        await autoForwardEntryToOwner(sock, entry);
                    }
                }
            } catch (err) {
                const msg = String(err?.message || 'err');
                const nonRetryable = /exceeds .* cap|unavailable/i.test(msg);

                // CDN প্রোপাগেশন ল্যাগে অটো জিটার রিট্রাই (1.8s -> 5s)
                if (!nonRetryable && attempt < RETRY_DELAYS_MS.length && !IS_CI) {
                    const waitMs = RETRY_DELAYS_MS[attempt];
                    scheduledRetry = true;
                    vaultMetrics.captureRetries += 1;
                    setTimeout(() => {
                        if (captureQueue.length < 10) {
                            captureQueue.push({ sock, entry, liveNode, attempt: attempt + 1 });
                            processCaptureQueue().catch(() => {});
                        } else {
                            inFlightCapture.delete(entry.msgId);
                        }
                    }, waitMs).unref();
                } else {
                    vaultMetrics.captureErrors += 1;
                    console.warn(`[VV-VAULT] Capture skipped (${entry.msgId.slice(-6)}): ${msg.slice(0, 80)}`);
                }
            } finally {
                if (!scheduledRetry) inFlightCapture.delete(entry.msgId);
            }
        }
    } finally {
        isProcessingQueue = false;
    }
}

function captureIncomingViewOnce(sock, mek) {
    if (!vaultConfig.captureEnabled || !mek?.key?.id || !mek?.message) return false;
    const msgId = mek.key.id;
    const chatId = mek.key.remoteJid || '';
    if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return false;

    const payload = extractViewOncePayload(mek.message, { allowNormalMedia: false });
    if (!payload) return false;

    const senderJid = mek.key.fromMe
        ? (sock?.user?.id || chatId)
        : (chatId.endsWith('@g.us') ? (mek.key.participant || chatId) : chatId);

    const existing = vaultIndex.get(msgId);
    if (existing?.filePath && fs.existsSync(existing.filePath)) return true;

    const entry = {
        msgId,
        chatId,
        senderJid,
        pushName: String(mek.pushName || '').slice(0, 32),
        fromMe: Boolean(mek.key.fromMe),
        key: {
            remoteJid: chatId,
            id: msgId,
            fromMe: Boolean(mek.key.fromMe),
            participant: mek.key.participant || undefined
        },
        mtype: payload.mtype,
        kind: payload.kind,
        mimetype: payload.node?.mimetype || (payload.kind === 'image' ? 'image/jpeg' : payload.kind === 'video' ? 'video/mp4' : 'audio/ogg; codecs=opus'),
        caption: String(payload.node?.caption || '').slice(0, 600),
        ptt: Boolean(payload.node?.ptt !== false),
        serializedNode: serializeMediaNode(payload.node),
        filePath: existing?.filePath || '',
        sizeBytes: existing?.sizeBytes || 0,
        ts: Date.now()
    };

    vaultIndex.set(msgId, entry);
    indexChatLatest(chatId, msgId);
    syncGlobalVaultMirror(entry);
    scheduleIndexSave();

    if (!IS_CI && !inFlightCapture.has(msgId) && hasDecryptionKeys(payload.node)) {
        inFlightCapture.add(msgId);
        if (captureQueue.length < 10) {
            captureQueue.push({ sock, entry, liveNode: payload.node, attempt: 0 });
            setImmediate(() => processCaptureQueue().catch(() => {}));
        } else {
            inFlightCapture.delete(msgId);
        }
    }
    return true;
}

// ==================================================
// ৮. ৬-স্তরের ক্যাসকেড রিকভারি (ডিস্ক + রিভার্স স্টাব + DirectPath + রাইট-থ্রু)
// ==================================================
function getLatestVaultEntryForChat(chatId = '', { offset = 1, allowGlobalFallback = false } = {}) {
    const idxFromEnd = Math.max(1, Number(offset) || 1);
    if (chatId) {
        const ids = chatLatestIndex.get(chatId);
        if (Array.isArray(ids) && ids.length) {
            const validList = ids.map((id) => vaultIndex.get(id)).filter(Boolean);
            const target = validList[validList.length - idxFromEnd];
            if (target) return target;
        }
    }
    if (allowGlobalFallback && vaultIndex.size > 0) {
        const all = Array.from(vaultIndex.values()).sort((a, b) => b.ts - a.ts);
        return all[idxFromEnd - 1] || null;
    }
    return null;
}

function getRecentVaultEntries(limit = 5, chatId = '') {
    let arr = Array.from(vaultIndex.values());
    if (chatId) {
        const chatOnly = arr.filter((e) => e.chatId === chatId);
        if (chatOnly.length) arr = chatOnly;
    }
    return arr.sort((a, b) => b.ts - a.ts).slice(0, limit);
}

function findEntryByIdFuzzy(stanzaId = '') {
    if (!stanzaId) return null;
    const direct = vaultIndex.get(stanzaId);
    if (direct) return direct;
    const low = String(stanzaId).toLowerCase();
    for (const [k, v] of vaultIndex.entries()) {
        if (k.toLowerCase() === low || k.endsWith(stanzaId) || stanzaId.endsWith(k)) return v;
    }
    return null;
}

function findReverseStubMatch(chatId = '', ctx = null) {
    if (!chatId || !ctx?.quotedMessage || !isStrippedViewOnceStub(ctx.quotedMessage)) return null;
    const ids = chatLatestIndex.get(chatId);
    if (!Array.isArray(ids) || !ids.length) return null;

    const now = Date.now();
    const quotedSender = stripDevice(ctx.participant || '');
    for (let i = ids.length - 1; i >= 0; i--) {
        const e = vaultIndex.get(ids[i]);
        if (!e || (now - e.ts) > 20 * 60 * 1000) continue;
        if (!quotedSender || stripDevice(e.senderJid) === quotedSender || !chatId.endsWith('@g.us')) {
            vaultMetrics.stubReverseHits += 1;
            return e;
        }
    }
    return null;
}

async function readStreamToBufferSafe(node, kind) {
    let stream = null;
    try {
        stream = await withTimeout(downloadContentFromMessage(node, kind), 12000, 'vv_live_open_timeout');
        const chunks = [];
        let total = 0;
        await withTimeout((async () => {
            for await (const chunk of stream) {
                total += chunk.length;
                if (total > MAX_SINGLE_FILE_BYTES) {
                    chunks.length = 0;
                    throw new Error('ফাইল সাইজ ১৪MB সীমা ছাড়িয়ে গেছে।');
                }
                chunks.push(chunk);
            }
        })(), DL_TIMEOUT_MS, 'vv_live_dl_timeout');

        if (total < 120) throw new Error('Empty stream');
        const out = Buffer.concat(chunks, total);
        if (!isValidMediaHeader(out, kind)) throw new Error('Corrupt media header');
        return out;
    } catch (err) {
        try { stream?.destroy?.(); } catch {}
        throw err;
    }
}

async function downloadBufferFromNode(sock, { mtype, kind, node, key }) {
    const cleanNode = rehydrateMediaNode(node);
    const declaredLen = Number(cleanNode?.fileLength?.low ?? cleanNode?.fileLength ?? 0);
    if (declaredLen > MAX_SINGLE_FILE_BYTES) {
        throw new Error(`ফাইলটি অনেক বড় (${formatBytes(declaredLen)})—১৪MB সীমার বাইরে।`);
    }
    if (!hasDecryptionKeys(cleanNode)) {
        throw new Error('এই পুরোনো ভিউ-ওয়ান্সটির এনক্রিপশন কী হোয়াটসঅ্যাপ মুছে দিয়েছে। নতুন আসা View-Once-এ চেষ্টা করো।');
    }

    if (typeof downloadContentFromMessage === 'function') {
        try {
            return await readStreamToBufferSafe(cleanNode, kind);
        } catch (firstErr) {
            // DirectPath রেসকিউ
            if (cleanNode.url && cleanNode.directPath && !/১৪MB/.test(String(firstErr?.message || ''))) {
                try {
                    const directOnly = { ...cleanNode };
                    delete directOnly.url;
                    const rescued = await readStreamToBufferSafe(directOnly, kind);
                    vaultMetrics.directPathRescues += 1;
                    return rescued;
                } catch {}
            }

            // Reupload রেসকিউ (উভয় প্রোটোবাফ র‍্যাপার)
            if (typeof downloadMediaMessage === 'function') {
                const variants = [
                    { key, message: { [mtype]: cleanNode } },
                    { key, message: { viewOnceMessageV2: { message: { [mtype]: cleanNode } } } }
                ];
                for (const fakeMsg of variants) {
                    try {
                        const rescued = await withTimeout(
                            downloadMediaMessage(
                                fakeMsg,
                                'buffer',
                                {},
                                { logger: SILENT_LOGGER, reuploadRequest: sock?.updateMediaMessage }
                            ),
                            DL_TIMEOUT_MS,
                            'vv_reupload_dl_timeout'
                        );
                        if (Buffer.isBuffer(rescued) && rescued.length >= 120 && rescued.length <= MAX_SINGLE_FILE_BYTES && isValidMediaHeader(rescued, kind)) {
                            return rescued;
                        }
                    } catch {}
                }
            }
            throw firstErr;
        }
    }
    throw new Error('মিডিয়া ডাউনলোড করা যায়নি।');
}

async function recoverViewOnceMedia(sock, chatId, message, { useLast = false, lastOffset = 1, targetMsgId = '', allowGlobalLast = false } = {}) {
    const started = Date.now();
    const ctx = extractContextInfo(message);
    const stanzaId = targetMsgId || ctx?.stanzaId || '';

    // ধাপ ক: সরাসরি ID ম্যাচ -> ফাজি ID ম্যাচ -> .vv last -> স্ট্রিপড-স্টাব রিভার্স ম্যাচ
    let entry = stanzaId ? findEntryByIdFuzzy(stanzaId) : null;
    if (!entry && useLast) {
        entry = getLatestVaultEntryForChat(chatId, { offset: lastOffset, allowGlobalFallback: allowGlobalLast });
    }
    if (!entry && ctx?.quotedMessage) {
        entry = findReverseStubMatch(chatId, ctx);
    }

    // ব্যাকগ্রাউন্ড ক্যাপচার এই মুহূর্তে চলমান থাকলে সর্বোচ্চ ৩ সেকেন্ড অপেক্ষা
    if (entry && inFlightCapture.has(entry.msgId)) {
        const waitUntil = Date.now() + 3000;
        while (inFlightCapture.has(entry.msgId) && Date.now() < waitUntil) {
            await new Promise((r) => setTimeout(r, 150));
        }
        entry = vaultIndex.get(entry.msgId) || entry;
    }

    // লেয়ার ১: ডিস্ক ভল্ট (১০০০% ইমিউন, ৫ms ইনস্ট্যান্ট হিট)
    if (entry?.filePath && fs.existsSync(entry.filePath) && isValidMediaHeader(entry.filePath, entry.kind)) {
        const st = fs.statSync(entry.filePath);
        if (st.size > 100) {
            vaultMetrics.diskHits += 1;
            return {
                ok: true,
                source: 'DISK-VAULT',
                filePath: entry.filePath,
                buffer: null,
                kind: entry.kind,
                mtype: entry.mtype,
                mimetype: entry.mimetype,
                caption: entry.caption || '',
                ptt: Boolean(entry.ptt),
                sizeBytes: st.size,
                senderJid: entry.senderJid,
                chatId: entry.chatId,
                msgId: entry.msgId,
                elapsedMs: Date.now() - started
            };
        }
    }

    // লেয়ার ২: ভল্টের সেভড ক্রিপ্টো কী রিহাইড্রেট করে লাইভ ডাউনলোড + রাইট-থ্রু ক্যাশ
    if (entry?.serializedNode) {
        const node = rehydrateMediaNode(entry.serializedNode);
        if (hasDecryptionKeys(node)) {
            const buf = await downloadBufferFromNode(sock, {
                mtype: entry.mtype,
                kind: entry.kind,
                node,
                key: entry.key
            });
            const savedPath = persistBufferWriteThrough({
                msgId: entry.msgId, chatId: entry.chatId, senderJid: entry.senderJid,
                mtype: entry.mtype, kind: entry.kind, mimetype: entry.mimetype,
                caption: entry.caption, ptt: entry.ptt
            }, buf);
            vaultMetrics.liveFallbacks += 1;
            return {
                ok: true,
                source: 'VAULT-KEYS',
                filePath: savedPath,
                buffer: buf,
                kind: entry.kind,
                mtype: entry.mtype,
                mimetype: entry.mimetype,
                caption: entry.caption || '',
                ptt: Boolean(entry.ptt),
                sizeBytes: buf.length,
                senderJid: entry.senderJid,
                chatId: entry.chatId,
                msgId: entry.msgId,
                elapsedMs: Date.now() - started
            };
        }
    }

    // লেয়ার ৩: lightweight_store থেকে আসল মেসেজ রিকভারি + রাইট-থ্রু ক্যাশ
    if (stanzaId && sock?.store?.loadMessage) {
        try {
            const orig = await sock.store.loadMessage(chatId, stanzaId);
            if (orig?.message) {
                const p = extractViewOncePayload(orig.message, { allowNormalMedia: true });
                if (p && hasDecryptionKeys(p.node)) {
                    const buf = await downloadBufferFromNode(sock, {
                        mtype: p.mtype,
                        kind: p.kind,
                        node: p.node,
                        key: orig.key || { remoteJid: chatId, id: stanzaId, participant: ctx?.participant || undefined, fromMe: false }
                    });
                    const meta = {
                        msgId: stanzaId, chatId, senderJid: orig.key?.participant || chatId,
                        mtype: p.mtype, kind: p.kind, mimetype: p.node.mimetype || '',
                        caption: String(p.node.caption || '').trim(), ptt: Boolean(p.node.ptt !== false)
                    };
                    const savedPath = persistBufferWriteThrough(meta, buf);
                    vaultMetrics.liveFallbacks += 1;
                    return {
                        ok: true,
                        source: 'STORE-RECOVER',
                        filePath: savedPath,
                        buffer: buf,
                        ...meta,
                        sizeBytes: buf.length,
                        elapsedMs: Date.now() - started
                    };
                }
            }
        } catch {}
    }

    // লেয়ার ৪: সরাসরি quotedMessage থেকে রিকভারি + রাইট-থ্রু ক্যাশ
    if (ctx?.quotedMessage) {
        const p = extractViewOncePayload(ctx.quotedMessage, { allowNormalMedia: false });
        if (!p) return { ok: false, notViewOnce: true, error: 'এটি কোনো View-Once (ছবি, ভিডিও বা ভয়েস) মেসেজ নয়!' };

        const buf = await downloadBufferFromNode(sock, {
            mtype: p.mtype,
            kind: p.kind,
            node: p.node,
            key: { remoteJid: chatId, id: stanzaId || message?.key?.id, participant: ctx.participant || undefined, fromMe: false }
        });
        const meta = {
            msgId: stanzaId || `q_${Date.now()}`, chatId, senderJid: ctx.participant || chatId,
            mtype: p.mtype, kind: p.kind, mimetype: p.node.mimetype || '',
            caption: String(p.node.caption || '').trim(), ptt: Boolean(p.node.ptt !== false)
        };
        const savedPath = persistBufferWriteThrough(meta, buf);
        vaultMetrics.liveFallbacks += 1;
        return {
            ok: true,
            source: 'QUOTED-LIVE',
            filePath: savedPath,
            buffer: buf,
            ...meta,
            sizeBytes: buf.length,
            elapsedMs: Date.now() - started
        };
    }

    return {
        ok: false,
        noTarget: true,
        error: useLast
            ? 'এই চ্যাটে সম্প্রতি কোনো View-Once আসেনি (ভল্ট খালি)।'
            : 'কোনো View-Once মেসেজে রিপ্লাই দাও অথবা `.vv last` ব্যবহার করো।'
    };
}

/**
 * ২৫৬MB RAM-সেফ ও iOS/Android-প্লেয়েবল ডেলিভারি ইঞ্জিন
 */
async function sendUnlockedMedia(sock, destJid, { filePath = '', buffer = null, kind = 'image', mimetype = '', ptt = true, sizeBytes = 0, caption = '' }, sendOpts = {}) {
    const hasDisk = Boolean(filePath && fs.existsSync(filePath));
    const hasBuf = Buffer.isBuffer(buffer) && buffer.length > 0;
    if (!hasDisk && !hasBuf) throw new Error('আনলকড মিডিয়া ফাইল পাওয়া যায়নি।');

    const useDiskStream = hasDisk && (!hasBuf || sizeBytes >= STREAM_SEND_THRESHOLD_BYTES || getRssMb() >= 195);
    const mediaInput = useDiskStream ? { url: filePath } : (hasBuf ? buffer : fs.readFileSync(filePath));

    const mc = getMayaCoreLazy();
    const sendFn = typeof mc?.safeSend === 'function'
        ? (payload, opts) => mc.safeSend(sock, destJid, payload, opts)
        : (payload, opts) => sock.sendMessage(destJid, payload, opts);

    if (kind === 'image') {
        await sendFn({ image: mediaInput, mimetype: mimetype || 'image/jpeg', caption }, sendOpts);
        return;
    }
    if (kind === 'video') {
        await sendFn({ video: mediaInput, mimetype: mimetype || 'video/mp4', caption }, sendOpts);
        return;
    }

    const cleanMime = String(mimetype || 'audio/ogg; codecs=opus').toLowerCase();
    const isOggOpus = cleanMime.includes('ogg') || cleanMime.includes('opus');
    await sendFn({
        audio: mediaInput,
        mimetype: isOggOpus ? 'audio/ogg; codecs=opus' : (mimetype || 'audio/mp4'),
        ptt: Boolean(ptt && isOggOpus)
    }, sendOpts);
    if (caption) await sendFn({ text: caption }, sendOpts);
}

// ==================================================
// ৯. কনফিগ কন্ট্রোল ও ডায়াগনস্টিকস
// ==================================================
function setAutoForward(enabled, { includeGroups = null } = {}) {
    vaultConfig.autoForward = Boolean(enabled);
    if (typeof includeGroups === 'boolean') vaultConfig.autoForwardGroups = includeGroups;
    saveVaultConfig();
    return { ...vaultConfig };
}

function getVaultConfig() {
    return { ...vaultConfig };
}

function clearVaultAll() {
    const count = vaultIndex.size;
    for (const id of Array.from(vaultIndex.keys())) removeVaultEntry(id);
    chatLatestIndex.clear();
    flushVaultIndex();
    return count;
}

function getVaultStats() {
    let diskBytes = 0;
    let diskReadyCount = 0;
    for (const e of vaultIndex.values()) {
        if (e.filePath && fs.existsSync(e.filePath)) {
            diskReadyCount += 1;
            diskBytes += Number(e.sizeBytes || 0);
        }
    }
    return {
        totalEntries: vaultIndex.size,
        diskReadyCount,
        diskMb: Number((diskBytes / (1024 * 1024)).toFixed(2)),
        autoForward: vaultConfig.autoForward,
        autoForwardGroups: vaultConfig.autoForwardGroups,
        queueLen: captureQueue.length,
        metrics: { ...vaultMetrics }
    };
}

module.exports = {
    captureIncomingViewOnce,
    recoverViewOnceMedia,
    sendUnlockedMedia,
    extractContextInfo,
    extractViewOncePayload,
    rehydrateMediaNode,
    isValidMediaHeader,
    getLatestVaultEntryForChat,
    getRecentVaultEntries,
    setAutoForward,
    getVaultConfig,
    clearVaultAll,
    pruneVaultQuota,
    flushVaultIndex,
    getVaultStats,
    formatBytes,
    formatAgoBn
};
