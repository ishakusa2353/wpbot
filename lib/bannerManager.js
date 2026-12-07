'use strict';
/**
 * Maya Stage 1 S22 — banner manager (plan §3.4, §6 S22, §8 D-1/D-6).
 *
 * Claude left NO code for this — only a blueprint — so this module is built
 * fresh. `setBanner(tenantId, imagePath, caption)` / `getBanner(tenantId)` /
 * `clearBanner(tenantId)`; per-tenant isolation is MANDATORY — the banner
 * record lives in `data/tenants/<tenantId>/banner.json` (already gitignored
 * by S0 C-9) and a tenant can only ever read its own record.
 *
 * Validation (Item 5 rules, NON-negotiable):
 *  - size cap ≤100KB (MAX_BANNER_BYTES) AND ≥200 bytes (MIN_BANNER_BYTES —
 *    the same floor S9's bannerScanner uses, so the 2-byte stubs in assets/
 *    are refused, never silently installed);
 *  - magic-byte gate = the EXISTING shared engine
 *    `viewOnceVault.isValidMediaHeader(buf, 'image')` (the same gate S9's
 *    scanner and buttonEngine use). NO duplicate magic-byte function is
 *    written here (Claude's duplicate was explicitly excluded, §3.3-6).
 *    If the gate module cannot be loaded, setBanner FAILS CLOSED (refuses)
 *    instead of guessing.
 *  - caption goes through the WhatsApp Markdown sanitizer
 *    (`lib/textSanitizer.js`: normalizeWhatsAppMarkdown +
 *    balanceWhatsAppMarkdown) — no second sanitizer is written here.
 *  - invalid / too-large / missing file → refused with an honest message,
 *    never a broken banner.
 *
 * Source resolution reuses S9's `lib/bannerScanner.js`
 * `scanAssetsDirForBanner()` — no directory-scan logic is duplicated here:
 *  - imagePath is an existing directory → scanner picks the banner from it;
 *  - imagePath is a bare filename → looked up in the assets dir;
 *  - otherwise imagePath is used as a file path as given.
 *
 * No-banner fallback: the bot still has NO real banner image (2-byte stubs
 * in assets/; Prime will supply a real 760x400 JPEG later). getBanner()
 * returns null when nothing is set (or the stored file is gone / no longer
 * valid) and every entry point answers honestly instead of inventing one.
 *
 * BANNER_UPDATE intent: the intent ONLY routes — all real logic lives here.
 * `classifyBannerText()` / `handleBannerIntent()` are called from main.js
 * (wake path, owner-only, AFTER the ITEM 6a mute/negation guard, like the
 * S7 router). The negation guard follows the Phase-2 ITEM 6b firewall
 * pattern (lib/ownerAgent.js detectNegatedActionKind): banner-change verb +
 * করো-family + না/na, with the same "না হলে" exclusion and the Bengali
 * lookahead (no \b after "না"). "ব্যানার বদলিও না" can therefore NEVER
 * trigger a banner change — it returns NEGATED_BANNER_UPDATE and changes
 * nothing. Negation is always checked BEFORE any positive match.
 *
 * No WhatsApp send happens inside this module — callers (main.js) send the
 * returned `reply` strings via safeSend.
 */

const fs = require('fs');
const path = require('path');

const tenantManager = (() => {
    try { return require('./tenantManager'); } catch { return null; }
})();

const bannerScanner = (() => {
    try { return require('./bannerScanner'); } catch { return null; }
})();

const textSanitizer = (() => {
    try { return require('./textSanitizer'); } catch { return null; }
})();

const MAX_BANNER_BYTES = 100 * 1024; // 100KB cap (Item 5)
const MIN_BANNER_BYTES = 200; // same floor as bannerScanner (2-byte stubs refused)
const BANNER_FILENAME = 'banner.json';
const BANNER_VERSION = 1;
const MAX_CAPTION_CHARS = 500;

// --- Phase-2 ITEM 6b negation-firewall pattern, banner flavour -------------
// বাংলা "না"-র পরে \b কাজ করে না (বাংলা অক্ষর non-word), তাই শেষে
// (?![\u0980-\u09FFa-z]) লুকআহেড; "না হলে" (otherwise) negation নয় —
// (?!\s*হলে) দিয়ে বাদ দেওয়া হয়েছে। ownerAgent.js NEGATED_*_RES দেখুন।
const BANNER_WORD_RE = /(?:ব্যানার|banner)/i;
const BANNER_CHANGE_VERB_RE = /(?:বদলা(?:ও|বে|বেন|বো|নো)?|বদলি(?:ও|য়ে)?|বদল(?:া|ে|াও)?|চেঞ্জ|change|আপডেট|update|সেট|set)/i;
const NEGATED_BANNER_RES = [
    // "ব্যানার বদলিও না", "ব্যানার চেঞ্জ করো না", "ব্যানার বদলাবে না",
    // "ব্যানারটা বদলিও না" — (?:টা|টি)? suffix-সহ
    /(?:ব্যানার|banner)(?:টা|টি)?\s*(?:বদলা(?:ও|বে|বেন|বো|নো)?|বদলি(?:ও|য়ে)?|বদল(?:া|ে|াও)?|চেঞ্জ|change|আপডেট|update|সেট|set)\s*(?:করো|কোরো|করিও|করিস|করবেন|করবো|দিও|দিবে|দিয়েন|kor(?:o|io|is|ben|bo)|dio)?\s*(?:না|na|nah)(?!\s*হলে)(?![\u0980-\u09FFa-z])/i,
    // "ব্যানারটা বদলিও না" — ব্যানার + (যেকোনো শব্দ) + করো/দিও-পরিবার + না
    /(?:ব্যানার|banner)[^।\n]{0,40}?\s*(?:করো|কোরো|করিও|করিস|করবেন|করবো|দিও|দিবে|দিয়েন|kor(?:o|io|is|ben|bo)|dio)\s*(?:না|na|nah)(?!\s*হলে)(?![\u0980-\u09FFa-z])/i,
    // ইংরেজি: don't/do not/never + change/update/set + (the) banner
    /\b(?:do\s*not|don't|dont|never)\s+(?:change|update|set)\s+(?:the\s+)?(?:ব্যানার|banner)\b/i,
    // বাংলা: না + ব্যানার-বদল (কমা ছাড়া) — "না ব্যানার বদলাও"
    /(?:^|[\s।!])না(?![\u0980-\u09FFa-z])\s+(?:ব্যানার|banner)\s*(?:বদলা|বদলি|চেঞ্জ|আপডেট)/i
];
// NOTE: বাংলা শব্দের পরে \b কাজ করে না (বাংলা অক্ষর non-word) — তাই শেষে
// (?![\u0980-\u09FFa-z]) লুকআহেড (ITEM 6b প্যাটার্ন)।
const BANNER_STATUS_RE = /(?:ব্যানার|banner)\s*(?:দেখাও|দেখা|স্ট্যাটাস|status|কী|কি|আছে|কোনটা)(?![\u0980-\u09FFa-z])/i;
const BANNER_FILE_TOKEN_RE = /([\w.\-\/]+\.(?:png|jpe?g|webp)|assets)/i;

function isNegatedBannerChange(rawText = '') {
    const t = String(rawText || '').trim();
    if (!t || !BANNER_WORD_RE.test(t)) return false;
    return NEGATED_BANNER_RES.some((re) => re.test(t));
}

function sanitizeTenantId(tenantId) {
    const clean = String(tenantId || 'root').replace(/[^A-Za-z0-9_-]/g, '_');
    return clean || 'root';
}

function getBannerRecordPath(tenantId) {
    const safeId = sanitizeTenantId(tenantId);
    if (typeof tenantManager?.getTenantDir === 'function') {
        return path.join(tenantManager.getTenantDir(safeId), BANNER_FILENAME);
    }
    return path.join(process.cwd(), 'data', 'tenants', safeId, BANNER_FILENAME);
}

function defaultAssetsDir() {
    return path.join(process.cwd(), 'assets');
}

/**
 * Caption → WhatsApp Markdown sanitizer (lib/textSanitizer.js reuse)।
 * normalize + balance: `**bold**` → `*bold*`, অসমাপ্ত `*` বন্ধ হয়।
 * স্যানিটাইজার মডিউল না থাকলে শুধু trim + cap (caption display-only;
 * কখনো থ্রো করে না)।
 */
function sanitizeCaption(caption = '') {
    let out = String(caption || '').trim();
    if (!out) return '';
    try {
        if (typeof textSanitizer?.normalizeWhatsAppMarkdown === 'function') {
            out = textSanitizer.normalizeWhatsAppMarkdown(out);
        }
        if (typeof textSanitizer?.balanceWhatsAppMarkdown === 'function') {
            out = textSanitizer.balanceWhatsAppMarkdown(out);
        }
    } catch {}
    if (out.length > MAX_CAPTION_CHARS) out = out.slice(0, MAX_CAPTION_CHARS).trim();
    return out;
}

/**
 * Shared magic-byte gate — viewOnceVault.isValidMediaHeader, lazily required
 * (bannerScanner-এর isValidImageHead-এর মতোই)। মডিউল না থাকলে null (caller
 * fail-closed করবে)। এখানে কোনো magic-byte টেবিল নেই (§3.3-6)।
 */
function isValidImageHead(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 3) return null;
    try {
        const vov = require('./viewOnceVault');
        if (typeof vov?.isValidMediaHeader === 'function') {
            return vov.isValidMediaHeader(buf, 'image');
        }
    } catch {}
    return null;
}

function readHeadBytes(full, n = 16) {
    const fd = fs.openSync(full, 'r');
    try {
        const head = Buffer.alloc(n);
        fs.readSync(fd, head, 0, n, 0);
        return head;
    } finally {
        fs.closeSync(fd);
    }
}

/**
 * imagePath → আসল ফাইল পাথ (বা '' যদি না মেলে)।
 *  - ডিরেক্টরি → S9 scanner (scanAssetsDirForBanner) দিয়ে রেজোলভ;
 *  - bare filename → assets dir-এ খোঁজা;
 *  - নাহলে দেওয়া পাথটাই ফাইল হিসেবে।
 * কখনো থ্রো করে না।
 */
function resolveBannerSource(imagePath, deps = {}) {
    const src = String(imagePath || '').trim();
    if (!src) return '';
    const assetsDir = deps.assetsDir || defaultAssetsDir();
    try {
        if (fs.existsSync(src) && fs.statSync(src).isDirectory()) {
            if (typeof bannerScanner?.scanAssetsDirForBanner === 'function') {
                return bannerScanner.scanAssetsDirForBanner(src) || '';
            }
            return '';
        }
        if (fs.existsSync(src) && fs.statSync(src).isFile()) return path.resolve(src);
        const inAssets = path.join(assetsDir, src);
        if (fs.existsSync(inAssets) && fs.statSync(inAssets).isFile()) return inAssets;
        return '';
    } catch {
        return '';
    }
}

function loadRecord(tenantId) {
    const p = getBannerRecordPath(tenantId);
    let data = null;
    try {
        if (typeof tenantManager?.readJsonSafe === 'function') data = tenantManager.readJsonSafe(p, null);
        else if (fs.existsSync(p)) data = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch { return null; }
    if (!data || typeof data !== 'object') return null;
    if (data.version !== BANNER_VERSION) return null;
    if (data.tenantId !== sanitizeTenantId(tenantId)) return null; // never trust a foreign tenant's file
    return data;
}

function saveRecord(tenantId, record) {
    const p = getBannerRecordPath(tenantId);
    if (typeof tenantManager?.atomicWriteJson === 'function') {
        return tenantManager.atomicWriteJson(p, record);
    }
    try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
        fs.renameSync(tmp, p);
        return true;
    } catch { return false; }
}

function formatKb(bytes) {
    return (bytes / 1024).toFixed(1);
}

function statusReply(record) {
    if (!record) {
        return 'ℹ️ কোনো ব্যানার সেট করা নেই — বটের এখনো আসল ব্যানার ছবি নেই।\n\nব্যবহার:\n`.banner <ফাইল>` — assets-এর ছবি দিয়ে ব্যানার সেট করো (≤100KB, PNG/JPEG/WEBP)\n`.banner clear` — ব্যানার মুছে ফেলো\n`.banner` — বর্তমান ব্যানার দেখো';
    }
    const caption = record.caption ? `\nক্যাপশন: ${record.caption}` : '';
    return `🖼️ *ব্যানার সেট করা আছে*\nফাইল: ${record.fileName || path.basename(record.imagePath || '')} (${formatKb(record.bytes || 0)} KB)${caption}\n\nবদলাতে: \`.banner <ফাইল>\` • মুছতে: \`.banner clear\``;
}

/**
 * setBanner(tenantId, imagePath, caption) — returns
 * { ok, reason, reply, banner? }.
 * reason: 'ok' | 'empty' | 'not_found' | 'too_small' | 'too_large' |
 *         'bad_magic' | 'gate_unavailable' | 'save_failed'.
 * deps: { assetsDir? } — injected in tests.
 */
function setBanner(tenantId, imagePath, caption = '', deps = {}) {
    const src = String(imagePath || '').trim();
    if (!src) {
        return { ok: false, reason: 'empty', reply: '❌ ব্যবহার: `.banner <ফাইল>` — কোনো ফাইল দেওয়া হয়নি।' };
    }
    const resolved = resolveBannerSource(src, deps);
    if (!resolved) {
        return { ok: false, reason: 'not_found', reply: `❌ "${src}" — এমন কোনো ছবি পাওয়া যায়নি (assets ফোল্ডারে আছে কি না দেখো)। ব্যানার বদলানো হয়নি।` };
    }
    let size = 0;
    try {
        const st = fs.statSync(resolved);
        if (!st.isFile()) throw new Error('not a file');
        size = st.size;
    } catch {
        return { ok: false, reason: 'not_found', reply: `❌ "${src}" পড়া যায়নি — ব্যানার বদলানো হয়নি।` };
    }
    if (size < MIN_BANNER_BYTES) {
        return { ok: false, reason: 'too_small', reply: `❌ "${path.basename(resolved)}" মাত্র ${size} বাইট — এটা আসল ছবি নয় (stub/খালি ফাইল)। ব্যানার বদলানো হয়নি।` };
    }
    if (size > MAX_BANNER_BYTES) {
        return { ok: false, reason: 'too_large', reply: `❌ "${path.basename(resolved)}" ${formatKb(size)} KB — ব্যানারের সর্বোচ্চ 100 KB। ছোট করে আবার চেষ্টা করো। ব্যানার বদলানো হয়নি।` };
    }
    let head = null;
    try {
        head = readHeadBytes(resolved, 16);
    } catch {
        return { ok: false, reason: 'not_found', reply: `❌ "${path.basename(resolved)}" পড়া যায়নি — ব্যানার বদলানো হয়নি।` };
    }
    const valid = isValidImageHead(head);
    if (valid === null) {
        // Fail-closed: magic-byte gate ছাড়া কোনো ফাইলকে ব্যানার হিসেবে
        // বিশ্বাস করা হয় না।
        return { ok: false, reason: 'gate_unavailable', reply: '❌ ছবি যাচাইয়ের ইঞ্জিন লোড হয়নি — ব্যানার বদলানো হয়নি। পরে আবার চেষ্টা করো।' };
    }
    if (!valid) {
        return { ok: false, reason: 'bad_magic', reply: `❌ "${path.basename(resolved)}" আসল ছবি নয় (ম্যাজিক-বাইট মেলেনি — HTML/টেক্সট ফাইল হতে পারে)। ব্যানার বদলানো হয়নি।` };
    }
    const cleanCaption = sanitizeCaption(caption);
    const record = {
        version: BANNER_VERSION,
        tenantId: sanitizeTenantId(tenantId),
        imagePath: path.resolve(resolved),
        fileName: path.basename(resolved),
        bytes: size,
        caption: cleanCaption,
        updatedAt: Date.now()
    };
    if (!saveRecord(tenantId, record)) {
        return { ok: false, reason: 'save_failed', reply: '❌ ব্যানার সেভ করা যায়নি — পরে আবার চেষ্টা করো।' };
    }
    return { ok: true, reason: 'ok', reply: `✅ ব্যানার সেট হয়েছে — ${record.fileName} (${formatKb(size)} KB)${cleanCaption ? `\nক্যাপশন: ${cleanCaption}` : ''}`, banner: record };
}

/**
 * getBanner(tenantId) — stored record, or null when no banner is set.
 * Stored ফাইলটি মুছে গেলে / আর বৈধ না থাকলে null (stale রেকর্ডকে
 * ব্যানার হিসেবে দেখানো হয় না — honest no-banner fallback)।
 */
function getBanner(tenantId) {
    const record = loadRecord(tenantId);
    if (!record || !record.imagePath) return null;
    try {
        const st = fs.statSync(record.imagePath);
        if (!st.isFile() || st.size < MIN_BANNER_BYTES || st.size > MAX_BANNER_BYTES) return null;
        if (!isValidImageHead(readHeadBytes(record.imagePath, 16))) return null;
    } catch {
        return null;
    }
    return record;
}

/**
 * clearBanner(tenantId) — returns { ok, reason, reply }.
 * reason: 'ok' | 'none'.
 */
function clearBanner(tenantId) {
    const p = getBannerRecordPath(tenantId);
    const had = loadRecord(tenantId);
    try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
        return { ok: false, reason: 'save_failed', reply: '❌ ব্যানার মুছতে পারিনি — পরে আবার চেষ্টা করো।' };
    }
    if (!had) {
        return { ok: false, reason: 'none', reply: 'ℹ️ মুছার মতো কোনো ব্যানার সেট করা নেই।' };
    }
    return { ok: true, reason: 'ok', reply: '🗑️ ব্যানার মুছে ফেলা হয়েছে — এখন কোনো ব্যানার সেট করা নেই।' };
}

/**
 * BANNER_UPDATE intent classifier (deterministic, non-LLM)।
 * Returns { type: 'BANNER_UPDATE'|'NEGATED_BANNER_UPDATE'|'BANNER_STATUS'|null,
 *           source?, caption? }.
 * Negation ALWAYS checked first (ITEM 6b pattern) — "ব্যানার বদলিও না"
 * কখনো BANNER_UPDATE হয় না।
 */
function classifyBannerText(rawText = '') {
    const text = String(rawText || '').trim();
    if (!text || !BANNER_WORD_RE.test(text)) return null;
    if (isNegatedBannerChange(text)) {
        return { type: 'NEGATED_BANNER_UPDATE', source: 'negation_guard' };
    }
    if (BANNER_STATUS_RE.test(text)) {
        return { type: 'BANNER_STATUS', source: 'natural' };
    }
    if (BANNER_CHANGE_VERB_RE.test(text)) {
        const m = text.match(BANNER_FILE_TOKEN_RE);
        return { type: 'BANNER_UPDATE', source: m ? m[1] : '', caption: '', natural: true };
    }
    return null;
}

/**
 * Wake-path BANNER_UPDATE routing (owner-only; main.js calls this AFTER
 * the ITEM 6a mute/negation guard, like the S7 router). Returns
 * { handled: boolean, reply? }. handled=false → caller continues the
 * normal LLM flow. NEVER changes a banner on negated text.
 */
function handleBannerIntent({ tenantId = 'root', userText = '', deps = {} } = {}) {
    const intent = classifyBannerText(userText);
    if (!intent) return { handled: false };
    if (intent.type === 'NEGATED_BANNER_UPDATE') {
        return { handled: true, reply: 'ঠিক আছে বস, ব্যানার বদলানো হয়নি — আগের ব্যানারই আছে।' };
    }
    if (intent.type === 'BANNER_STATUS') {
        return { handled: true, reply: statusReply(getBanner(tenantId)) };
    }
    if (intent.type === 'BANNER_UPDATE') {
        if (!intent.source) {
            return {
                handled: true,
                reply: `${statusReply(getBanner(tenantId))}\n\nকোন ফাইল দিয়ে বদলাবো, বস? যেমন: \`.banner banner.png\``
            };
        }
        const res = setBanner(tenantId, intent.source, '', deps);
        return { handled: true, reply: res.reply };
    }
    return { handled: false };
}

/**
 * Dot-command entry point (called from main.js, owner-only, after the
 * ITEM 6a mute/negation guard). args is the raw text after `.banner`.
 * Returns { handled: true, reply }.
 */
function handleBannerCommand(sock, chatId, message, args = '', { tenantId = 'root', deps = {} } = {}) {
    const argText = String(args || '').trim();
    const low = argText.toLowerCase();
    if (!argText) {
        return { handled: true, reply: statusReply(getBanner(tenantId)) };
    }
    if (low === 'clear' || low === 'মুছো' || low === 'মুছে ফেলো') {
        const res = clearBanner(tenantId);
        return { handled: true, reply: res.reply };
    }
    if (low === 'status' || low === 'দেখাও') {
        return { handled: true, reply: statusReply(getBanner(tenantId)) };
    }
    // `.banner set <source> [caption]` — 'set' উপসর্গ বাদ দাও।
    let rest = argText;
    if (/^set\s+/i.test(rest)) rest = rest.replace(/^set\s+/i, '');
    // Negation guard on the dot path too: the `.banner` command itself IS
    // the banner context, so check the phrase as "ব্যানার <args>" — a
    // negated phrase must never be treated as a source filename.
    if (isNegatedBannerChange(`ব্যানার ${rest}`)) {
        return { handled: true, reply: 'ঠিক আছে বস, ব্যানার বদলানো হয়নি — আগের ব্যানারই আছে।' };
    }
    const parts = rest.split(/\s+/);
    const source = parts[0] || '';
    const caption = parts.slice(1).join(' ');
    const res = setBanner(tenantId, source, caption, deps);
    return { handled: true, reply: res.reply };
}

module.exports = {
    MAX_BANNER_BYTES,
    MIN_BANNER_BYTES,
    BANNER_FILENAME,
    setBanner,
    getBanner,
    clearBanner,
    resolveBannerSource,
    sanitizeCaption,
    getBannerRecordPath,
    isNegatedBannerChange,
    classifyBannerText,
    handleBannerIntent,
    handleBannerCommand,
    statusReply
};
