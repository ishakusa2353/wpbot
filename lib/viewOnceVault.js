/**
 * PRIME MONIR • Maya v2.2 ULTRA — View-Once Disk Vault
 * =====================================================
 * index.js-এর প্রাইমারি ভিউ-ওয়ান্স ভল্ট: ইনকামিং ভিউ-ওয়ান্স মেসেজ ধরে
 * RAM ভল্টে (global.__MAYA_VV_VAULT__) রাখে, আর মিডিয়াটা ডিস্কে
 * (./vv_vault/) স্ট্রিম করে সেভ করে — ৩ বার রিট্রাই সহ।
 *
 * চুক্তি (index.js যা খোঁজে):
 *   captureIncomingViewOnce(sockRef, mek) — নতুন ভিউ-ওয়ান্স ধরো
 *   getVaultStats()                        — { totalEntries, diskReadyCount, diskMb, autoForward }
 *   pruneVaultQuota(aggressive)            — কোটা ছাড়ালে পুরনো এন্ট্রি ছাঁটো
 *   flushVaultIndex()                      — শাটডাউনে ইনডেক্স ডিস্কে ফ্লাশ করো
 *
 * নোট:
 *  - .vv কমান্ড RAM ভল্ট থেকেই রিকভারি করে (commands/viewonce.js);
 *    ডিস্ক কপিটা টেকসই ব্যাকআপ + টেলিমেট্রির জন্য। রিস্টার্টের পর ডিস্ক
 *    থেকে অটো-রিকভারি এখনো ওয়্যার করা হয়নি — ভবিষ্যৎ কাজ।
 *  - vv_vault/ রানটাইম ডেটা; .gitignore-এ আছে, কমিট হয় না।
 *  - কোনো ধাপেই থ্রো করে না — সব ব্যর্থতা নীরবে হজম হয়, যাতে বট না মরে।
 */
'use strict';

const fs = require('fs');
const path = require('path');

const baileys = (() => {
    try { return require('@whiskeysockets/baileys'); } catch {
        try { return require('baileys'); } catch { return {}; }
    }
})();
// D6-3 — overridable downloader (tests inject a fake stream; production
// uses Baileys' downloadContentFromMessage).
let downloadContentFromMessage = typeof baileys.downloadContentFromMessage === 'function'
    ? baileys.downloadContentFromMessage
    : null;

function setDownloaderForTests(fn) {
    downloadContentFromMessage = typeof fn === 'function' ? fn : null;
    return true;
}


// D4-1 — canonical unwrapper (same guarded pattern as baileys above).
const mayaUnwrap = (() => {
    try { return require('./mayaUnwrap'); } catch { return null; }
})();

// D6-1 (§6, Q19) — log-only arrival diagnostics (guarded; the vault
// must never die if the diagnostics module is absent).
const viewOnceDiagnostics = (() => {
    try { return require('./viewOnceDiagnostics'); } catch { return null; }
})();


let VAULT_DIR = path.join(__dirname, '..', 'vv_vault');

// D6-3 — tests point the vault at a tmp dir (never the repo vv_vault/).
function setVaultDirForTests(dir) {
    VAULT_DIR = String(dir || '');
    return VAULT_DIR;
}

function indexFilePath() {
    return path.join(VAULT_DIR, 'index.json');
}

// HF3 (§1.3) — auto-forward config (ported from the orphan
// commands/viewOnceVault.js — the orphan itself stays untouched, Q20).
// Config file: <VAULT_DIR>/vault_config.json — the LIVE vault dir
// (vv_vault/), NOT the orphan's data/vv_vault/. Read fresh on every
// access (tiny file, rare reads) so setVaultDirForTests + runtime edits
// are always honoured; no require-time cache to go stale.
const VAULT_CONFIG_DEFAULTS = Object.freeze({ autoForward: false, autoForwardGroups: true });

function vaultConfigFilePath() {
    return path.join(VAULT_DIR, 'vault_config.json');
}

function getVaultConfig() {
    try {
        const raw = fs.readFileSync(vaultConfigFilePath(), 'utf8');
        const c = JSON.parse(raw);
        if (c && typeof c === 'object') {
            return {
                autoForward: Boolean(c.autoForward),
                autoForwardGroups: c.autoForwardGroups !== false
            };
        }
    } catch {}
    return { ...VAULT_CONFIG_DEFAULTS };
}

function saveVaultConfig(cfg) {
    try {
        if (!ensureDir()) return false;
        return writeFileAtomicSync(vaultConfigFilePath(), JSON.stringify(cfg, null, 2));
    } catch { return false; }
}

// `.vv auto on` = forward ALL incoming view-once to the owner DM;
// `.vv auto dm` = forward DM/private chats only (no groups);
// `.vv auto off` = no forwarding. Capture itself is unconditional —
// "auto" gates only the forward, never the save.
function setAutoForward(enabled, { includeGroups = null } = {}) {
    const cfg = getVaultConfig();
    cfg.autoForward = Boolean(enabled);
    if (typeof includeGroups === 'boolean') cfg.autoForwardGroups = includeGroups;
    saveVaultConfig(cfg);
    return { ...cfg };
}

function formatBytesLocal(bytes = 0) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const MAX_RAM_ENTRIES = 40;                 // index.js লেগ্যাসি ফলব্যাকের সাথে মিলিয়ে
const MAX_DISK_FILES = 60;
const MAX_DISK_BYTES = 120 * 1024 * 1024;   // 120 MB
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;   // viewonce.js MAX_VV_BYTES-এর সাথে মিলিয়ে
const MAX_AGE_MS = 24 * 60 * 60 * 1000;     // 24 ঘণ্টা
const RETRY_DELAYS_MS = [400, 900, 1600];   // ৩ বার রিট্রাই
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'ptvMessage'];

// D6-3 (orphan port) — per-chat latest index (`.vv last/list`) + rescue
// counter. chatLatestIndex: chatId -> [msgId...] (cap 8, oldest first).
const STREAM_SEND_THRESHOLD_BYTES = 2.5 * 1024 * 1024; // orphan value
const CHAT_LATEST_CAP = 8;
const chatLatestIndex = new Map();
let directPathRescues = 0;


function getRamVault() {
    if (!global.__MAYA_VV_VAULT__) global.__MAYA_VV_VAULT__ = new Map();
    return global.__MAYA_VV_VAULT__;
}

function ensureDir() {
    try { fs.mkdirSync(VAULT_DIR, { recursive: true }); return true; } catch { return false; }
}

function loadIndex() {
    try {
        const raw = fs.readFileSync(indexFilePath(), 'utf8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
}

// Item 1b — atomic disk write (same-dir .tmp-<pid>-... + fs.renameSync,
// tmp removed on error) so a SIGTERM mid-write can never tear index.json.
function writeFileAtomicSync(filePath, content) {
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    try {
        fs.writeFileSync(tmp, content, 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        return false;
    }
}

function saveIndex(list) {
    try {
        if (!ensureDir()) return false;
        return writeFileAtomicSync(indexFilePath(), JSON.stringify(list, null, 2));
    } catch { return false; }
}

function safeId(id) {
    const s = String(id || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
    return s || 'vv';
}

function kindFor(mtype) {
    if (mtype === 'imageMessage') return 'image';
    if (mtype === 'audioMessage') return 'audio';
    return 'video'; // videoMessage, ptvMessage
}

function extFor(kind, mimetype) {
    const mt = String(mimetype || '').toLowerCase();
    if (mt.includes('png')) return 'png';
    if (mt.includes('webp')) return 'webp';
    if (mt.includes('gif')) return 'gif';
    if (mt.includes('mp4')) return 'mp4';
    if (mt.includes('ogg') || mt.includes('opus')) return 'ogg';
    if (mt.includes('mp3') || mt.includes('mpeg')) return 'mp3';
    if (mt.includes('jpeg') || mt.includes('jpg')) return 'jpg';
    if (kind === 'image') return 'jpg';
    if (kind === 'audio') return 'ogg';
    return 'mp4';
}

// viewonce.js-এর unwrapOuterMessage-এর মতোই, ৬ লেয়ার পর্যন্ত খোলে
function unwrapLayers(msgObj) {
    // D4-1 — canonical unwrapper (lib/mayaUnwrap.js); the old loop
    // below stays only as the fallback when the module is absent.
    if (mayaUnwrap?.unwrapMessage) return mayaUnwrap.unwrapMessage(msgObj);
    let m = msgObj || {};
    for (let i = 0; i < 6; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.deviceSentMessage?.message) { m = m.deviceSentMessage.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
        break;
    }
    return m;
}

function isViewOnceMessage(cur) {
    if (!cur || typeof cur !== 'object') return false;
    return Boolean(
        cur.viewOnceMessage ||
        cur.viewOnceMessageV2 ||
        cur.viewOnceMessageV2Extension ||
        cur.imageMessage?.viewOnce ||
        cur.videoMessage?.viewOnce ||
        cur.audioMessage?.viewOnce ||
        cur.ptvMessage?.viewOnce
    );
}

function findMediaNode(message) {
    const cur = unwrapLayers(message);
    for (const mtype of MEDIA_KEYS) {
        const node = cur[mtype];
        if (!node || typeof node !== 'object') continue;
        return { mtype, kind: kindFor(mtype), node };
    }
    return null;
}

function hasDecryptionKeys(node) {
    return Boolean(node && (node.mediaKey || node.directPath || node.url));
}

// ম্যাজিক-বাইট যাচাই — ভুল করে 403 HTML পেজ মিডিয়া হিসেবে সেভ হওয়া ঠেকায়
const MAGIC = {
    image: [
        [0xFF, 0xD8, 0xFF],                               // JPEG
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], // PNG
        [0x47, 0x49, 0x46, 0x38],                         // GIF
        [0x42, 0x4D],                                     // BMP
    ],
    video: [
        [0x1A, 0x45, 0xDF, 0xA3],                         // WebM/MKV
    ],
    audio: [
        [0x49, 0x44, 0x33],                               // MP3 ID3
        [0xFF, 0xFB], [0xFF, 0xF3], [0xFF, 0xF2],         // MP3 frames
        [0x4F, 0x67, 0x67, 0x53],                         // OggS (OGG/Opus)
        [0x66, 0x4C, 0x61, 0x43],                         // fLaC
    ],
};

function startsWith(buf, sig) {
    if (!buf || buf.length < sig.length) return false;
    for (let i = 0; i < sig.length; i++) if (buf[i] !== sig[i]) return false;
    return true;
}

function isFtyp(buf, brands) {
    // MP4/MOV/M4A/HEIC: bytes 4..8 == 'ftyp' + brand
    if (!buf || buf.length < 12) return false;
    if (buf[4] !== 0x66 || buf[5] !== 0x74 || buf[6] !== 0x79 || buf[7] !== 0x70) return false;
    const brand = buf.toString('ascii', 8, 12);
    return brands.some((b) => brand.startsWith(b));
}

function riffChunkIs(buf, tag) {
    return startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && buf.length >= 12 && buf.toString('ascii', 8, 12) === tag;
}

function isValidMediaHeader(buf, kind) {
    try {
        if (!buf || typeof buf.length !== 'number' || buf.length < 3) return false;
        const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
        // HTML/টেক্সট কখনো মিডিয়া নয় (403 এরর পেজ ধরা)
        if (b[0] === 0x3C) return false; // '<'
        if (kind === 'image') {
            if (MAGIC.image.some((s) => startsWith(b, s))) return true;
            if (isFtyp(b, ['heic', 'heix', 'hevc', 'mif1', 'msf1'])) return true;
            if (riffChunkIs(b, 'WEBP')) return true;
            return false;
        }
        if (kind === 'video') {
            if (MAGIC.video.some((s) => startsWith(b, s))) return true;
            if (isFtyp(b, ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'dash', '3gp', '3gpp', '3g2', 'qt  ', 'MQT '])) return true;
            if (riffChunkIs(b, 'AVI ')) return true;
            return false;
        }
        if (kind === 'audio') {
            if (MAGIC.audio.some((s) => startsWith(b, s))) return true;
            if (isFtyp(b, ['M4A ', 'M4B ', 'mp42', 'isom'])) return true;
            if (riffChunkIs(b, 'WAVE')) return true;
            return false;
        }
        // অজানা kind: যেকোনো পরিচিত মিডিয়া ম্যাজিক চলবে
        return [...MAGIC.image, ...MAGIC.video, ...MAGIC.audio].some((s) => startsWith(b, s))
            || isFtyp(b, ['isom', 'mp41', 'M4A ']);
    } catch { return false; }
}

function sleep(ms) {
    return new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        if (t.unref) t.unref();
    });
}

// মিডিয়া ডাউনলোড করে ডিস্কে স্ট্রিম করে লেখে (৩ বার রিট্রাই)। ব্যর্থ হলে null।
// D6-3 (orphan trick — DirectPath-rescue): url-টোকেন এক্সপায়ার্ড হলে
// url মুছে শুধু directPath দিয়ে mmg.whatsapp.net থেকে আবার চেষ্টা করা
// হয় (সাইজ-ক্যাপ ছাড়ানো ছাড়া সব ব্যর্থতায়)। সফল রেসকিউ গোনা হয়।
async function downloadToDisk(entryId, media, chatId = '') {
    if (!downloadContentFromMessage) return null;
    const ext = extFor(media.kind, media.node.mimetype);
    const fileName = `${safeId(entryId)}_${Date.now()}.${ext}`;
    const filePath = path.join(VAULT_DIR, fileName);
    let capExceeded = false;
    async function attemptDownload(node) {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                if (!ensureDir()) return null;
                const stream = await downloadContentFromMessage(node, media.kind);
                let total = 0;
                let head = Buffer.alloc(0);
                const out = fs.createWriteStream(filePath);
                try {
                    for await (const chunk of stream) {
                        total += chunk.length;
                        if (head.length < 16) head = Buffer.concat([head, chunk]).subarray(0, 16);
                        if (total > MAX_MEDIA_BYTES) { capExceeded = true; throw new Error('media exceeds 16MB cap'); }
                        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
                    }
                } finally {
                    await new Promise((resolve) => out.end(resolve));
                }
                if (total < 100) { try { fs.unlinkSync(filePath); } catch {} return null; }
                // ম্যাজিক হেডার মেলেনি মানে এটা মিডিয়া নয় (যেমন 403 HTML পেজ) — ফেলে দাও
                if (!isValidMediaHeader(head, media.kind)) { try { fs.unlinkSync(filePath); } catch {} return null; }
                return { file: fileName, bytes: total };
            } catch {
                try { fs.unlinkSync(filePath); } catch {}
                if (attempt < 2) await sleep(RETRY_DELAYS_MS[attempt]);
            }
        }
        return null;
    }
    let saved = await attemptDownload(media.node);
    if (!saved && !capExceeded && media.node?.url && media.node?.directPath) {
        const directOnly = { ...media.node };
        delete directOnly.url;
        saved = await attemptDownload(directOnly);
        if (saved) directPathRescues += 1;
    }
    return saved;
}

function captureIncomingViewOnce(sockRef, mek) {
    try {
        // D6-4 (§6) — restart disk-recovery (once per process) + RAM
        // age-eviction run before every capture, so a stale vault can
        // never serve a 24h+ entry.
        ensureRecovered();
        evictAgedRamEntries();
        if (!mek?.key?.id || !mek?.message) return false;
        const id = mek.key.id;

        // ephemeral/deviceSent লেয়ার খুলে ভিউ-ওয়ান্স কিনা যাচাই (ফলব্যাকের মতোই)
        let cur = mek.message;
        for (let i = 0; i < 4; i++) {
            if (cur?.ephemeralMessage?.message) cur = cur.ephemeralMessage.message;
            else if (cur?.deviceSentMessage?.message) cur = cur.deviceSentMessage.message;
            else break;
        }
        if (!isViewOnceMessage(cur)) return false;

        // D6-1 (§6, Q19) — log-only arrival diagnostic: booleans +
        // metadata only, never keys/bytes. A view-once with no media
        // node at all (stripped) is logged too, all-false — that IS
        // the signal the 7-day observation is waiting for.
        try {
            const _media0 = findMediaNode(mek.message);
            const _node0 = _media0 ? _media0.node : null;
            const _wrapper = mek.message?.ephemeralMessage ? 'ephemeralMessage'
                : mek.message?.viewOnceMessageV2Extension ? 'viewOnceMessageV2Extension'
                : mek.message?.viewOnceMessageV2 ? 'viewOnceMessageV2'
                : mek.message?.viewOnceMessage ? 'viewOnceMessage'
                : mek.message?.deviceSentMessage ? 'deviceSentMessage' : 'direct';
            const _ts = Number(mek.messageTimestamp || mek.message?.messageTimestamp || 0);
            const _ageSec = _ts > 0 ? Math.max(0, Math.round(Date.now() / 1000 - _ts)) : null;
            viewOnceDiagnostics?.logArrival?.({
                hasMediaKey: Boolean(_node0?.mediaKey),
                hasDirectPath: Boolean(_node0?.directPath),
                hasUrl: Boolean(_node0?.url),
                wrapper: _wrapper,
                ageSec: _ageSec,
                chatKind: String(mek.key?.remoteJid || '').endsWith('@g.us') ? 'group' : 'dm'
            });
        } catch {}


        // ১. RAM ভল্ট — .vv রিকভারি এখান থেকেই পড়ে
        const ram = getRamVault();
        const _chatId = String(mek.key?.remoteJid || '');
        const _senderJid = String(mek.key?.participant || mek.key?.remoteJid || '');
        ram.set(id, { key: mek.key, message: cur, ts: Date.now(), chatId: _chatId, senderJid: _senderJid });
        while (ram.size > MAX_RAM_ENTRIES) ram.delete(ram.keys().next().value);

        // D6-3 (orphan port) — per-chat latest index (`.vv last/list`):
        // newest last, cap 8 per chat.
        try {
            if (_chatId) {
                const list = (chatLatestIndex.get(_chatId) || []).filter((x) => x !== id);
                list.push(id);
                if (list.length > CHAT_LATEST_CAP) list.splice(0, list.length - CHAT_LATEST_CAP);
                chatLatestIndex.set(_chatId, list);
            }
        } catch {}

        // ২. ডিস্ক ভল্ট — ফায়ার-অ্যান্ড-ফরগেট, কখনো থ্রো করে না
        const media = findMediaNode(mek.message);
        if (media && hasDecryptionKeys(media.node)) {
            downloadToDisk(id, media, _chatId).then((saved) => {
                if (!saved) return;
                try {
                    const list = loadIndex().filter((e) => e.id !== id);
                    list.push({ id, file: saved.file, kind: media.kind, mtype: media.mtype, bytes: saved.bytes, ts: Date.now(), chatId: _chatId, senderJid: _senderJid });
                    saveIndex(list);
                    pruneVaultQuota(false);
                    // HF3 (§1.3) — auto-forward: after a successful disk
                    // capture, forward to the owner DM when enabled
                    // (DM-only when autoForwardGroups is false).
                    try {
                        if (getVaultConfig().autoForward) {
                            autoForwardEntryToOwner(sockRef, {
                                msgId: id,
                                filePath: path.join(VAULT_DIR, saved.file),
                                kind: media.kind,
                                mimetype: media.node?.mimetype || '',
                                ptt: media.node?.ptt,
                                sizeBytes: saved.bytes,
                                chatId: _chatId,
                                senderJid: _senderJid,
                                fromMe: Boolean(mek.key?.fromMe),
                                pushName: mek.pushName || '',
                                caption: media.node?.caption || ''
                            }).catch(() => {});
                        }
                    } catch {}
                } catch {}
            }).catch(() => {});
        }
        return true;
    } catch { return false; }
}

function getVaultStats() {
    try {
        ensureRecovered();
        evictAgedRamEntries();
        const ram = global.__MAYA_VV_VAULT__ instanceof Map ? global.__MAYA_VV_VAULT__.size : 0;
        const list = loadIndex();
        let diskReadyCount = 0;
        let diskBytes = 0;
        for (const e of list) {
            try {
                const st = fs.statSync(path.join(VAULT_DIR, String(e.file || '')));
                if (st.isFile()) { diskReadyCount++; diskBytes += st.size; }
            } catch {}
        }
        const cfg = getVaultConfig();
        return {
            totalEntries: ram,
            diskReadyCount,
            diskMb: Math.round((diskBytes / (1024 * 1024)) * 10) / 10,
            // HF3 (§1.3) — real config, not hardcoded false: `.dash` Auto
            // reads this (main.js vvAuto), so the toggle shows up live.
            autoForward: cfg.autoForward,
            autoForwardGroups: cfg.autoForwardGroups,
            directPathRescues,
            recoveredFromDisk: _lastRecovery ? _lastRecovery.recovered : 0
        };
    } catch {
        return { totalEntries: 0, diskReadyCount: 0, diskMb: 0, autoForward: false, autoForwardGroups: true, directPathRescues };
    }
}

// HF3 (§1.3) — auto-forward to the owner DM (ported from the orphan).
// Guards: config off / no sock / no file / own message / already
// forwarded / group when groups excluded / already in the owner DM.
const autoForwardedIds = new Set();

function resetAutoForwardForTests() {
    autoForwardedIds.clear();
    return true;
}

function getOwnerSelfDmJid(sock) {
    try {
        const mc = require('./mayaCore');
        if (typeof mc?.getOwnerJid === 'function') {
            const j = mc.getOwnerJid(sock);
            if (j && !j.endsWith('@g.us')) return j;
        }
    } catch {}
    try {
        const settings = require('../settings');
        const rootPhone = String(settings.rootSuperOwner || settings.ownerNumber || '').replace(/\D/g, '');
        if (rootPhone) return `${rootPhone}@s.whatsapp.net`;
    } catch {}
    const botPhone = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    return botPhone ? `${botPhone}@s.whatsapp.net` : '';
}

async function autoForwardEntryToOwner(sock, entry) {
    const cfg = getVaultConfig();
    if (!cfg.autoForward || !sock?.user || !entry?.filePath) return false;
    if (entry.fromMe || autoForwardedIds.has(entry.msgId)) return false;
    const isGroup = String(entry.chatId || '').endsWith('@g.us');
    if (isGroup && !cfg.autoForwardGroups) return false;
    const ownerJid = getOwnerSelfDmJid(sock);
    if (!ownerJid || ownerJid === entry.chatId) return false;
    autoForwardedIds.add(entry.msgId);
    if (autoForwardedIds.size > 100) autoForwardedIds.delete(autoForwardedIds.values().next().value);
    try {
        let senderNum = String(entry.senderJid || 'Unknown').split('@')[0];
        try {
            const mc = require('./mayaCore');
            if (typeof mc?.resolvePhone === 'function') senderNum = mc.resolvePhone(entry.senderJid) || senderNum;
        } catch {}
        const typeBadge = entry.kind === 'image' ? '🖼️ IMAGE' : entry.kind === 'video' ? '🎬 VIDEO' : '🎙️ VOICE';
        const caption = [
            '╭─◈ 🕵️ *AUTO-SAVED VIEW-ONCE*',
            `│ ✦ *টাইপ:* \`${typeBadge}\` | *সাইজ:* \`${formatBytesLocal(entry.sizeBytes)}\``,
            `│ ✦ *প্রেরক:* ${entry.pushName ? `${entry.pushName} ` : ''}(\`${senderNum}\`)`,
            `│ ✦ *স্থান:* ${isGroup ? 'গ্রুপ চ্যাট' : 'প্রাইভেট ইনবক্স'}`,
            ...(entry.caption ? [`│ ✦ *ক্যাপশন:* _${String(entry.caption).slice(0, 260)}_`] : []),
            '╰───────────────────◈'
        ].join('\n');
        await sendUnlockedMedia(sock, ownerJid, {
            filePath: entry.filePath,
            kind: entry.kind,
            mimetype: entry.mimetype || '',
            ptt: entry.ptt,
            sizeBytes: entry.sizeBytes,
            caption
        });
        return true;
    } catch (err) {
        console.warn('[VV-VAULT] Auto-forward skipped:', err?.message || 'err');
        return false;
    }
}

function pruneVaultQuota(aggressive) {
    try {
        const hard = aggressive === true;
        // RAM: FIFO ছাঁটাই
        const ram = getRamVault();
        const ramCap = hard ? Math.floor(MAX_RAM_ENTRIES / 2) : MAX_RAM_ENTRIES;
        while (ram.size > ramCap) ram.delete(ram.keys().next().value);

        // Disk: মেয়াদ + ফাইল সংখ্যা + মোট সাইজ — সবচেয়ে পুরনোটা আগে যায়
        const maxFiles = hard ? Math.floor(MAX_DISK_FILES / 2) : MAX_DISK_FILES;
        const maxBytes = hard ? Math.floor(MAX_DISK_BYTES / 2) : MAX_DISK_BYTES;
        const maxAge = hard ? 6 * 60 * 60 * 1000 : MAX_AGE_MS;
        const now = Date.now();
        const list = loadIndex();
        const kept = [];
        let freedBytes = 0;
        for (const e of list) {
            const fp = path.join(VAULT_DIR, String(e.file || ''));
            let st = null;
            try { st = fs.statSync(fp); } catch {}
            if (!st || !st.isFile() || (now - Number(e.ts || 0) > maxAge)) {
                if (st) { try { fs.unlinkSync(fp); freedBytes += st.size; } catch {} }
                continue;
            }
            kept.push({ ...e, bytes: st.size });
        }
        kept.sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));
        let totalBytes = kept.reduce((s, e) => s + Number(e.bytes || 0), 0);
        while ((kept.length > maxFiles || totalBytes > maxBytes) && kept.length) {
            const old = kept.shift();
            try {
                const fp = path.join(VAULT_DIR, String(old.file || ''));
                const st = fs.statSync(fp);
                fs.unlinkSync(fp);
                freedBytes += st.size;
                totalBytes -= st.size;
            } catch { totalBytes -= Number(old.bytes || 0); }
        }
        saveIndex(kept);
        return { ram: ram.size, disk: kept.length, freedBytes };
    } catch { return { ram: 0, disk: 0, freedBytes: 0 }; }
}

function flushVaultIndex() {
    try {
        // ইনডেক্সে থাকা অথচ ডিস্কে নেই এমন এন্ট্রি ছেঁটে ইনডেক্সটা টেকসই করে লেখো
        const list = loadIndex();
        const kept = list.filter((e) => {
            try { return fs.statSync(path.join(VAULT_DIR, String(e.file || ''))).isFile(); } catch { return false; }
        });
        saveIndex(kept);
        return true;
    } catch { return false; }
}

// D6-1 (§6, Q19) — diagnostics passthrough for /health + .dash
// (safe aggregates only; null when the diagnostics module is absent).
function getViewOnceDiagnostics() {
    try { return viewOnceDiagnostics?.getDiagnostics?.() || null; } catch { return null; }
}

// ── D6-4 (§6) — 24h age-eviction (RAM) + restart disk-recovery ─────────
// The disk index already age-evicts in pruneVaultQuota; the RAM vault
// only had a FIFO cap (a 40-entry burst could keep a 23h-old entry
// while a fresh one was evicted). RAM entries now expire by AGE (24h),
// and a restart rehydrates the per-chat latest index from the disk
// index — merged with live RAM captures, never replacing them.

function evictAgedRamEntries(now = Date.now()) {
    try {
        const ram = getRamVault();
        let evicted = 0;
        for (const [id, e] of [...ram.entries()]) {
            if (now - Number(e?.ts || 0) > MAX_AGE_MS) { ram.delete(id); evicted += 1; }
        }
        // Drop latest-index ids whose entry is gone from BOTH stores.
        const diskIds = new Set(loadIndex().map((e) => e.id));
        for (const [chatId, ids] of [...chatLatestIndex.entries()]) {
            const kept = ids.filter((id) => ram.has(id) || diskIds.has(id));
            if (kept.length === 0) chatLatestIndex.delete(chatId);
            else if (kept.length !== ids.length) chatLatestIndex.set(chatId, kept);
        }
        return { evicted, ram: ram.size };
    } catch { return { evicted: 0, ram: 0 }; }
}

let _recoveredOnce = false;
let _lastRecovery = null;

function recoverFromDisk() {
    try {
        const list = loadIndex();
        const now = Date.now();
        const fresh = [];
        let pruned = 0;
        for (const e of list) {
            const fp = path.join(VAULT_DIR, String(e.file || ''));
            let ok = false;
            try { ok = fs.statSync(fp).isFile(); } catch { ok = false; }
            if (!ok) { pruned += 1; continue; }
            if (now - Number(e.ts || 0) > MAX_AGE_MS) {
                try { fs.unlinkSync(fp); } catch {}
                pruned += 1;
                continue;
            }
            fresh.push(e);
        }
        if (pruned > 0) saveIndex(fresh);
        // Rebuild the per-chat latest index: live RAM captures first,
        // then surviving disk entries (dedupe, oldest-first, cap 8).
        const merged = new Map(); // chatId -> Map(id -> ts)
        const put = (chatId, id, ts) => {
            if (!chatId || !id) return;
            if (!merged.has(chatId)) merged.set(chatId, new Map());
            const m = merged.get(chatId);
            if (!m.has(id) || Number(ts || 0) > Number(m.get(id) || 0)) m.set(id, Number(ts || 0));
        };
        for (const [chatId, ids] of chatLatestIndex) {
            for (const id of ids) {
                const e = getRamVault().get(id);
                put(chatId, id, e?.ts || 0);
            }
        }
        for (const e of fresh) put(String(e.chatId || ''), e.id, e.ts);
        chatLatestIndex.clear();
        for (const [chatId, m] of merged) {
            const ordered = [...m.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
            chatLatestIndex.set(chatId, ordered.slice(-CHAT_LATEST_CAP));
        }
        _lastRecovery = { recovered: fresh.length, pruned, at: Date.now() };
        _recoveredOnce = true;
        return { ..._lastRecovery };
    } catch {
        return { recovered: 0, pruned: 0, at: Date.now() };
    }
}

function ensureRecovered() {
    if (_recoveredOnce) return _lastRecovery;
    return recoverFromDisk();
}

function resetRecoveryForTests() {
    _recoveredOnce = false;
    _lastRecovery = null;
    return true;
}

// ── D6-3 (§6, orphan port) ──────────────────────────────────────────────
// Unique tricks ported from commands/viewOnceVault.js (the orphan stays
// in place — Q20: deletion needs separate approval):
//   1. DirectPath-rescue (in downloadToDisk above + downloadBufferFromNode
//      below): expired URL token -> retry with directPath only.
//   2. `.vv last/list`: per-chat latest index + recoverViewOnceMedia +
//      sendUnlockedMedia. The main.js:2912 branch that calls these was
//      dead (lib never exported them) — it is live from this step on.

function getRssMbLocal() {
    try { return Math.round(process.memoryUsage().rss / (1024 * 1024)); } catch { return 0; }
}

// Buffer download with DirectPath-rescue. Throws on failure (never a
// silent null) — callers turn the error into a Bengali reply.
async function downloadBufferFromNode({ mtype, kind, node }) {
    if (!downloadContentFromMessage) throw new Error('downloadContentFromMessage unavailable');
    const cleanNode = (node && typeof node === 'object') ? node : {};
    if (!hasDecryptionKeys(cleanNode)) {
        // VV-FIX D7 — "পুরোনো" লেবেল ভুল: বয়সের সঙ্গে এই ফেইলিউরের
        // কোনো সম্পর্ক নেই — কী আসার সময়ই পৌঁছায়নি, অথবা সংরক্ষণ
        // করা যায়নি। সৎ কারণ; code দিয়ে sanitizer-কে সৎ টিপ দেয়।
        const _e = new Error('এই ভিউ-ওয়ান্সটির এনক্রিপশন কী বটের কাছে পৌঁছায়নি — আসার সময়ই ডিক্রিপ্ট হয়নি, অথবা সংরক্ষণ করা যায়নি। প্রেরককে নতুন করে পাঠাতে বলো।');
        _e.code = 'VV_KEY_MISSING';
        throw _e;
    }
    let capExceeded = false;
    async function attempt(n) {
        const stream = await downloadContentFromMessage(n, kind);
        const chunks = [];
        let total = 0;
        for await (const chunk of stream) {
            total += chunk.length;
            if (total > MAX_MEDIA_BYTES) { capExceeded = true; throw new Error('media exceeds 16MB cap'); }
            chunks.push(chunk);
        }
        if (total < 100) throw new Error('Empty stream');
        const buf = Buffer.concat(chunks, total);
        if (!isValidMediaHeader(buf, kind)) throw new Error('Corrupt media header');
        return buf;
    }
    try {
        return await attempt(cleanNode);
    } catch (firstErr) {
        if (!capExceeded && cleanNode.url && cleanNode.directPath) {
            const directOnly = { ...cleanNode };
            delete directOnly.url;
            const buf = await attempt(directOnly);
            directPathRescues += 1;
            return buf;
        }
        throw firstErr;
    }
}

// Write-through: a live-recovered buffer is persisted to the disk vault
// (same atomic tmp+rename as the index writer). Returns the file path
// ('' when the write fails — the buffer itself is still returned).
function saveBufferToDisk(meta, buf) {
    try {
        if (!ensureDir() || !Buffer.isBuffer(buf) || buf.length === 0) return '';
        const ext = extFor(meta.kind, meta.mimetype);
        const fileName = `${safeId(meta.msgId)}_${Date.now()}.${ext}`;
        const filePath = path.join(VAULT_DIR, fileName);
        const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, filePath);
        const list = loadIndex().filter((e) => e.id !== meta.msgId);
        list.push({
            id: meta.msgId, file: fileName, kind: meta.kind, mtype: meta.mtype,
            bytes: buf.length, ts: Date.now(),
            chatId: meta.chatId || '', senderJid: meta.senderJid || ''
        });
        saveIndex(list);
        return filePath;
    } catch { return ''; }
}

function resolveEntry(msgId, chatId) {
    if (!msgId) return null;
    const ram = getRamVault();
    const ramEntry = ram.get(msgId) || null;
    const diskEntry = loadIndex().find((e) => e.id === msgId) || null;
    if (!ramEntry && !diskEntry) return null;
    return {
        msgId,
        chatId: chatId || ramEntry?.chatId || diskEntry?.chatId || '',
        senderJid: ramEntry?.senderJid || diskEntry?.senderJid || '',
        ts: ramEntry?.ts || diskEntry?.ts || 0,
        ramEntry,
        diskEntry
    };
}

function getLatestEntryForChat(chatId = '', { offset = 1, allowGlobalFallback = false } = {}) {
    const idx = Math.max(1, Number(offset) || 1);
    if (chatId) {
        const ids = chatLatestIndex.get(chatId);
        if (Array.isArray(ids) && ids.length) {
            // Newest first; skip ids whose entry is already gone.
            const ordered = [...ids].reverse();
            let seen = 0;
            for (const id of ordered) {
                const entry = resolveEntry(id, chatId);
                if (!entry) continue;
                seen += 1;
                if (seen === idx) return entry;
            }
        }
    }
    if (allowGlobalFallback) {
        const ram = getRamVault();
        const all = Array.from(ram.entries())
            .map(([id, e]) => ({ id, ts: e.ts || 0 }))
            .sort((a, b) => b.ts - a.ts);
        let seen = 0;
        for (const { id } of all) {
            const entry = resolveEntry(id, '');
            if (!entry) continue;
            seen += 1;
            if (seen === idx) return entry;
        }
    }
    return null;
}

function listRecentEntries(chatId = '', limit = 6) {
    const out = [];
    const ids = chatId ? (chatLatestIndex.get(chatId) || []) : [];
    const ordered = [...ids].reverse().slice(0, Math.max(1, Number(limit) || 6));
    const diskById = new Map(loadIndex().map((e) => [e.id, e]));
    for (const id of ordered) {
        const ramEntry = getRamVault().get(id);
        const diskEntry = diskById.get(id);
        if (!ramEntry && !diskEntry) continue;
        const media = ramEntry ? findMediaNode(ramEntry.message) : null;
        let hasDisk = false;
        if (diskEntry) {
            try { hasDisk = fs.statSync(path.join(VAULT_DIR, String(diskEntry.file || ''))).isFile(); } catch { hasDisk = false; }
        }
        out.push({
            msgId: id,
            kind: media?.kind || diskEntry?.kind || 'media',
            mtype: media?.mtype || diskEntry?.mtype || '',
            ts: ramEntry?.ts || diskEntry?.ts || 0,
            hasDisk
        });
    }
    return out;
}

function quotedStanzaIdOf(message) {
    try {
        const unwrapped = unwrapLayers(message?.message || {});
        return String(unwrapped?.extendedTextMessage?.contextInfo?.stanzaId || '');
    } catch { return ''; }
}

// ৩-স্তর রিকভারি (orphan-এর ক্যাসকেডের lib-সংস্করণ):
//   ১. ডিস্ক ভল্ট (ইনস্ট্যান্ট হিট) → ২. RAM কী + লাইভ ডাউনলোড
//   (DirectPath-rescue-সহ) + রাইট-থ্রু → ৩. quotedMessage সরাসরি।
// ব্যর্থতা কখনো throw নয় — { ok:false, error } (বাংলা) ফেরে, যাতে
// main.js-এর শাখা ইউজারকে কারণ জানাতে পারে।
async function recoverViewOnceMedia(sock, chatId, message, { useLast = false, lastOffset = 1, targetMsgId = '', allowGlobalLast = false } = {}) {
    const started = Date.now();
    const stanzaId = String(targetMsgId || '') || quotedStanzaIdOf(message);
    let entry = stanzaId ? resolveEntry(stanzaId, chatId) : null;
    if (!entry && useLast) entry = getLatestEntryForChat(chatId, { offset: lastOffset, allowGlobalFallback: allowGlobalLast });

    // Layer 1: disk vault.
    if (entry?.diskEntry) {
        try {
            const fp = path.join(VAULT_DIR, String(entry.diskEntry.file || ''));
            const st = fs.statSync(fp);
            if (st.isFile() && st.size > 100) {
                const head = fs.readFileSync(fp).subarray(0, 16);
                if (isValidMediaHeader(head, entry.diskEntry.kind)) {
                    return {
                        ok: true, source: 'DISK-VAULT', filePath: fp, buffer: null,
                        kind: entry.diskEntry.kind, mtype: entry.diskEntry.mtype, mimetype: '',
                        caption: '', ptt: false, sizeBytes: st.size,
                        senderJid: entry.senderJid, chatId: entry.chatId, msgId: entry.msgId,
                        elapsedMs: Date.now() - started
                    };
                }
            }
        } catch {}
    }

    // Layer 2: RAM vault keys -> live download + write-through.
    if (entry?.ramEntry) {
        const media = findMediaNode(entry.ramEntry.message);
        if (media && hasDecryptionKeys(media.node)) {
            try {
                const buf = await downloadBufferFromNode({ mtype: media.mtype, kind: media.kind, node: media.node });
                const savedPath = saveBufferToDisk({
                    msgId: entry.msgId, chatId: entry.chatId, senderJid: entry.senderJid,
                    mtype: media.mtype, kind: media.kind, mimetype: media.node.mimetype || '',
                    caption: String(media.node.caption || ''), ptt: Boolean(media.node.ptt !== false)
                }, buf);
                return {
                    ok: true, source: 'VAULT-KEYS', filePath: savedPath, buffer: buf,
                    kind: media.kind, mtype: media.mtype, mimetype: media.node.mimetype || '',
                    caption: String(media.node.caption || ''), ptt: Boolean(media.node.ptt !== false),
                    sizeBytes: buf.length, senderJid: entry.senderJid, chatId: entry.chatId,
                    msgId: entry.msgId, elapsedMs: Date.now() - started
                };
            } catch (err) {
                return { ok: false, error: String(err?.message || 'ডাউনলোড ব্যর্থ হয়েছে।').slice(0, 200) };
            }
        }
    }

    // Layer 3: quoted message directly.
    try {
        const unwrapped = unwrapLayers(message?.message || {});
        const quoted = unwrapped?.extendedTextMessage?.contextInfo?.quotedMessage || null;
        if (quoted) {
            if (!isViewOnceMessage(unwrapLayers(quoted))) {
                return { ok: false, notViewOnce: true, error: 'এটি কোনো View-Once (ছবি, ভিডিও বা ভয়েস) মেসেজ নয়!' };
            }
            const media = findMediaNode(quoted);
            if (media && hasDecryptionKeys(media.node)) {
                try {
                    const buf = await downloadBufferFromNode({ mtype: media.mtype, kind: media.kind, node: media.node });
                    const msgId = stanzaId || `q_${Date.now()}`;
                    const savedPath = saveBufferToDisk({
                        msgId, chatId, senderJid: String(message?.key?.participant || chatId),
                        mtype: media.mtype, kind: media.kind, mimetype: media.node.mimetype || '',
                        caption: String(media.node.caption || ''), ptt: Boolean(media.node.ptt !== false)
                    }, buf);
                    return {
                        ok: true, source: 'QUOTED-LIVE', filePath: savedPath, buffer: buf,
                        kind: media.kind, mtype: media.mtype, mimetype: media.node.mimetype || '',
                        caption: String(media.node.caption || ''), ptt: Boolean(media.node.ptt !== false),
                        sizeBytes: buf.length, senderJid: String(message?.key?.participant || chatId),
                        chatId, msgId, elapsedMs: Date.now() - started
                    };
                } catch (err) {
                    return { ok: false, error: String(err?.message || 'ডাউনলোড ব্যর্থ হয়েছে।').slice(0, 200) };
                }
            }
        }
    } catch {}

    return {
        ok: false,
        noTarget: true,
        error: useLast
            ? 'এই চ্যাটে সম্প্রতি কোনো View-Once আসেনি (ভল্ট খালি)।'
            : 'কোনো View-Once মেসেজে রিপ্লাই দাও অথবা `.vv last` ব্যবহার করো।'
    };
}

// Orphan-এর ডেলিভারি ইঞ্জিন (২.৫ MB-র উপরে / RAM ১৯৫ MB-র উপরে হলে
// ডিস্ক-স্ট্রিম, নইলে বাফার)। sock.sendMessage সরাসরি — main.js-এর
// safeSend-মোড়ক এই স্তরে নয়।
async function sendUnlockedMedia(sock, destJid, { filePath = '', buffer = null, kind = 'image', mimetype = '', ptt = true, sizeBytes = 0, caption = '' }, sendOpts = {}) {
    const hasDisk = Boolean(filePath && fs.existsSync(filePath));
    const hasBuf = Buffer.isBuffer(buffer) && buffer.length > 0;
    if (!hasDisk && !hasBuf) throw new Error('আনলকড মিডিয়া ফাইল পাওয়া যায়নি।');
    const useDiskStream = hasDisk && (!hasBuf || sizeBytes >= STREAM_SEND_THRESHOLD_BYTES || getRssMbLocal() >= 195);
    const mediaInput = useDiskStream ? { url: filePath } : (hasBuf ? buffer : fs.readFileSync(filePath));
    if (!sock || typeof sock.sendMessage !== 'function') throw new Error('sock unavailable');
    if (kind === 'image') {
        await sock.sendMessage(destJid, { image: mediaInput, mimetype: mimetype || 'image/jpeg', caption }, sendOpts);
        return;
    }
    if (kind === 'video') {
        await sock.sendMessage(destJid, { video: mediaInput, mimetype: mimetype || 'video/mp4', caption }, sendOpts);
        return;
    }
    const cleanMime = String(mimetype || 'audio/ogg; codecs=opus').toLowerCase();
    const isOggOpus = cleanMime.includes('ogg') || cleanMime.includes('opus');
    await sock.sendMessage(destJid, {
        audio: mediaInput,
        mimetype: isOggOpus ? 'audio/ogg; codecs=opus' : (mimetype || 'audio/mp4'),
        ptt: Boolean(ptt && isOggOpus)
    }, sendOpts);
    if (caption) await sock.sendMessage(destJid, { text: caption }, sendOpts);
}


module.exports = { captureIncomingViewOnce, getVaultStats, pruneVaultQuota, flushVaultIndex, isValidMediaHeader, getViewOnceDiagnostics, downloadBufferFromNode, saveBufferToDisk, getLatestEntryForChat, listRecentEntries, resolveEntry, recoverViewOnceMedia, sendUnlockedMedia, setDownloaderForTests, setVaultDirForTests, evictAgedRamEntries, recoverFromDisk, ensureRecovered, resetRecoveryForTests, setAutoForward, getVaultConfig, autoForwardEntryToOwner, resetAutoForwardForTests };
