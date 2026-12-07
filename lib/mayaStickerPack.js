'use strict';
/**
 * Maya — শেয়ার্ড স্টিকার-প্যাক লাইব্রেরি (.addspk/.delspk/.spk)।
 * প্যাক = একজন ইউজারের নাম-দেওয়া স্টিকার-সংগ্রহ; ডিস্কে থাকে
 * data/stickerpacks/ (রানটাইম ডেটা — কমিট হয় না):
 *   index.json — { version, packs: { "<owner>::<name>": { owner, name,
 *                  createdAt, updatedAt, dir, files: ["1.webp", ...] } } }
 *   packs/<sha1(owner::name)[0:16]>/<n>.webp — স্টিকার বাইট (WebP)।
 * সীমা: প্রতি ইউজারে সর্বোচ্চ ৫ প্যাক, প্রতি প্যাকে সর্বোচ্চ ১০ স্টিকার,
 * প্রতি স্টিকার সর্বোচ্চ 512KB। নাম: ১–২০ অক্ষর [a-z0-9_-]।
 * ছবি/ভিডিও → WebP রূপান্তরে sticker.js-এর প্রমাণিত ffmpeg ফ্ল্যাগ
 * ব্যবহার হয়; আগে থেকে WebP স্টিকার (quoted sticker) সরাসরি জমা হয়।
 * সব ফাংশন pure-ish: baseDir প্যারামিটার নেয় (টেস্টে tmp ডিরেক্টরি)।
 * ব্র্যান্ড: শুধু Maya/মায়া।
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { exec } = require('child_process');

const MAX_PACKS_PER_USER = 5;
const MAX_STICKERS_PER_PACK = 10;
const MAX_STICKER_BYTES = 512 * 1024;
const PACK_NAME_RE = /^[a-z0-9_-]{1,20}$/;

function defaultBaseDir() {
    return path.join(process.cwd(), 'data', 'stickerpacks');
}
function indexPath(baseDir) {
    return path.join(baseDir || defaultBaseDir(), 'index.json');
}
function packDirName(owner, name) {
    return crypto.createHash('sha1').update(String(owner) + '::' + String(name)).digest('hex').slice(0, 16);
}
function packKey(owner, name) {
    return String(owner) + '::' + String(name);
}
function validatePackName(raw) {
    const name = String(raw || '').trim().toLowerCase();
    if (!PACK_NAME_RE.test(name)) return { ok: false, name: '' };
    return { ok: true, name };
}
function isWebp(buffer) {
    if (!buffer || buffer.length < 12) return false;
    return buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
        && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50;
}
function loadIndex(baseDir) {
    const dir = baseDir || defaultBaseDir();
    try {
        const parsed = JSON.parse(fs.readFileSync(indexPath(dir), 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.packs && typeof parsed.packs === 'object') return parsed;
    } catch {}
    return { version: 1, packs: {} };
}
function saveIndex(baseDir, data) {
    const dir = baseDir || defaultBaseDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const fp = indexPath(dir);
    const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
    try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, fp);
        return true;
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
        return false;
    }
}
function listPacks(baseDir, owner) {
    const idx = loadIndex(baseDir);
    return Object.values(idx.packs)
        .filter((p) => p && p.owner === owner)
        .map((p) => ({ name: p.name, count: (p.files || []).length, createdAt: p.createdAt, updatedAt: p.updatedAt }))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
function countUserPacks(baseDir, owner) {
    return listPacks(baseDir, owner).length;
}
// নিজের প্যাক আগে, না পেলে একই নামে অন্যের প্যাক (পড়া/পাঠানোর জন্য)।
function findPack(baseDir, owner, name) {
    const idx = loadIndex(baseDir);
    const own = idx.packs[packKey(owner, name)];
    if (own) return { pack: own, key: packKey(owner, name), mine: true };
    for (const [key, p] of Object.entries(idx.packs)) {
        if (p && p.name === name) return { pack: p, key, mine: false };
    }
    return null;
}
function addSticker(baseDir, owner, name, webpBuffer) {
    const v = validatePackName(name);
    if (!v.ok) return { ok: false, error: 'invalid-name' };
    if (!webpBuffer || webpBuffer.length === 0) return { ok: false, error: 'empty' };
    if (webpBuffer.length > MAX_STICKER_BYTES) return { ok: false, error: 'too-big' };
    if (!isWebp(webpBuffer)) return { ok: false, error: 'not-webp' };
    const dir = baseDir || defaultBaseDir();
    const idx = loadIndex(dir);
    const key = packKey(owner, v.name);
    let pack = idx.packs[key];
    if (!pack) {
        if (countUserPacks(dir, owner) >= MAX_PACKS_PER_USER) return { ok: false, error: 'pack-limit' };
        pack = { owner, name: v.name, createdAt: Date.now(), updatedAt: Date.now(), dir: packDirName(owner, v.name), files: [] };
        idx.packs[key] = pack;
    }
    if (pack.files.length >= MAX_STICKERS_PER_PACK) return { ok: false, error: 'sticker-limit' };
    const packDir = path.join(dir, 'packs', pack.dir);
    try { fs.mkdirSync(packDir, { recursive: true }); } catch {}
    const fileName = (pack.files.length + 1) + '.webp';
    try {
        fs.writeFileSync(path.join(packDir, fileName), webpBuffer);
    } catch {
        return { ok: false, error: 'write-failed' };
    }
    pack.files.push(fileName);
    pack.updatedAt = Date.now();
    if (!saveIndex(dir, idx)) return { ok: false, error: 'write-failed' };
    return { ok: true, pack: v.name, index: pack.files.length, total: pack.files.length };
}
function removeSticker(baseDir, owner, name, target) {
    const v = validatePackName(name);
    if (!v.ok) return { ok: false, error: 'invalid-name' };
    const dir = baseDir || defaultBaseDir();
    const idx = loadIndex(dir);
    const key = packKey(owner, v.name);
    const pack = idx.packs[key];
    if (!pack) return { ok: false, error: 'no-pack' };
    const packDir = path.join(dir, 'packs', pack.dir);
    if (target === 'all') {
        try { fs.rmSync(packDir, { recursive: true, force: true }); } catch {}
        delete idx.packs[key];
        saveIndex(dir, idx);
        return { ok: true, removed: pack.files.length, packDeleted: true };
    }
    const n = Number(target);
    if (!Number.isInteger(n) || n < 1 || n > pack.files.length) return { ok: false, error: 'bad-index' };
    const fileName = pack.files[n - 1];
    try { fs.unlinkSync(path.join(packDir, fileName)); } catch {}
    pack.files.splice(n - 1, 1);
    // ফাইল-নাম আবার 1..N ক্রমে সাজাও।
    pack.files.forEach((f, i) => {
        const want = (i + 1) + '.webp';
        if (f !== want) {
            try { fs.renameSync(path.join(packDir, f), path.join(packDir, want)); } catch {}
        }
    });
    pack.files = pack.files.map((_, i) => (i + 1) + '.webp');
    pack.updatedAt = Date.now();
    if (!saveIndex(dir, idx)) return { ok: false, error: 'write-failed' };
    return { ok: true, removed: 1, packDeleted: false, total: pack.files.length };
}
function getStickerBuffer(baseDir, pack, index) {
    const dir = baseDir || defaultBaseDir();
    const fileName = (pack.files || [])[index - 1];
    if (!fileName) return null;
    try {
        return fs.readFileSync(path.join(dir, 'packs', pack.dir, fileName));
    } catch { return null; }
}

// ছবি/ভিডিও Buffer → 512x512 WebP স্টিকার (sticker.js-এর ffmpeg ফ্ল্যাগ)।
async function convertToStickerBuffer(inputBuffer, { animated = false } = {}) {
    if (!inputBuffer || inputBuffer.length === 0) throw new Error('empty input');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-spk-'));
    const tempInput = path.join(tmpDir, 'input');
    const tempOutput = path.join(tmpDir, 'sticker.webp');
    try {
        fs.writeFileSync(tempInput, inputBuffer);
        const cmd = animated
            ? `ffmpeg -y -i "${tempInput}" -vf "scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -quality 75 -compression_level 6 "${tempOutput}"`
            : `ffmpeg -y -i "${tempInput}" -vf "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000" -c:v libwebp -preset default -loop 0 -vsync 0 -pix_fmt yuva420p -quality 75 -compression_level 6 "${tempOutput}"`;
        await new Promise((resolve, reject) => {
            exec(cmd, { timeout: 25000 }, (error) => (error ? reject(error) : resolve()));
        });
        const out = fs.readFileSync(tempOutput);
        if (!out || out.length === 0) throw new Error('ffmpeg produced nothing');
        return out;
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
}

// quoted/নিজের মেসেজ থেকে মিডিয়া Buffer: sticker/image/video/document।
async function downloadMessageMedia(sock, chatId, message) {
    const m = (message && message.message) || {};
    const quoted = m.extendedTextMessage?.contextInfo?.quotedMessage || null;
    const quotedInfo = m.extendedTextMessage?.contextInfo || null;
    let target = null;
    let kind = '';
    if (quoted) {
        if (quoted.stickerMessage) { kind = 'sticker'; target = quoted.stickerMessage; }
        else if (quoted.imageMessage) { kind = 'image'; target = quoted.imageMessage; }
        else if (quoted.videoMessage) { kind = 'video'; target = quoted.videoMessage; }
        else if (quoted.documentMessage) { kind = 'document'; target = quoted.documentMessage; }
    }
    if (!target) {
        if (m.stickerMessage) { kind = 'sticker'; target = m.stickerMessage; }
        else if (m.imageMessage) { kind = 'image'; target = m.imageMessage; }
        else if (m.videoMessage) { kind = 'video'; target = m.videoMessage; }
        else if (m.documentMessage) { kind = 'document'; target = m.documentMessage; }
    }
    if (!target) return null;
    const animated = (target.mimetype || '').includes('gif')
        || (target.mimetype || '').includes('video')
        || Number(target.seconds) > 0;
    let buffer = null;
    if (typeof sock.downloadMediaMessage === 'function') {
        try {
            const dlMsg = quoted && quotedInfo
                ? { key: { remoteJid: chatId, id: quotedInfo.stanzaId, participant: quotedInfo.participant }, message: quoted }
                : message;
            // Baileys downloadMediaMessage-এর 2nd আর্গুমেন্ট 'buffer'/'stream'
            // (মিডিয়া-ধরন মেসেজ থেকেই বোঝে — sticker.js-এর মতো)।
            buffer = await sock.downloadMediaMessage(dlMsg, 'buffer', {}, { logger: undefined, reuploadRequest: sock.updateMediaMessage });
        } catch {}
    }
    if (!buffer) {
        try {
            const baileys = require('@whiskeysockets/baileys');
            if (typeof baileys.downloadContentFromMessage === 'function') {
                const stream = await baileys.downloadContentFromMessage(target, kind === 'document' ? 'document' : kind);
                let buf = Buffer.from([]);
                for await (const chunk of stream) buf = Buffer.concat([buf, chunk]);
                if (buf.length > 0) buffer = buf;
            }
        } catch {}
    }
    if (!buffer || buffer.length === 0) return null;
    return { buffer, kind, mimetype: target.mimetype || '', animated };
}

module.exports = {
    MAX_PACKS_PER_USER,
    MAX_STICKERS_PER_PACK,
    MAX_STICKER_BYTES,
    defaultBaseDir,
    validatePackName,
    isWebp,
    loadIndex,
    saveIndex,
    listPacks,
    countUserPacks,
    findPack,
    addSticker,
    removeSticker,
    getStickerBuffer,
    convertToStickerBuffer,
    downloadMessageMedia
};
