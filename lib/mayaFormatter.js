'use strict';
/**
 * Maya U2-F0 — Premium WhatsApp native text & UI engine (central formatter).
 *
 * PURE string-builder: কোনো sock / I-O / network নেই; প্রতিটি export
 * never-throw (ব্যর্থতায় নিরাপদ fallback — '' বা null বা ইনপুট-অপরিবর্তিত)।
 *
 * Composition-ক্রম (plan §3.2, বাধ্যতামূলক — ভাঙা যাবে না):
 *   formatter -> persona-scrub (শুধু AI-টেক্সটে) -> sanitizer
 *   -> Read More (sanitizer-এর 3500-cap-এর পরে) -> safeSend / sendInteractiveCard
 * এই মডিউল শুধু প্রথম ও চতুর্থ ধাপের pure-অংশ দেয়; ক্রমের প্রমাণ
 * tests/F0_formatter.composition.test.js-এ (আসল textSanitizer দিয়ে)।
 *
 * Eye-comfort নিয়ম (ভেতরে enforce করা, plan §3.2):
 *   - প্রতি লাইনে সর্বোচ্চ 1টি emoji (বাড়তি emoji মুছে ফেলা হয়)
 *   - প্রতি কার্ডে সর্বোচ্চ 12টি সারি (বাড়তি সারি "+আরও Nটি" লাইনে মোড়া)
 *   - প্রতি লাইনে সর্বোচ্চ 2টি style-span (বাড়তিগুলোর marker খুলে ফেলা হয়)
 *   - nesting সর্বোচ্চ 1 (ইতিমধ্যে style করা টেক্সটে wrapper আর জড়ায় না)
 *   - kv-র value সর্বোচ্চ 38 visible-অক্ষর (বাড়তি '…' দিয়ে কাটা)
 *
 * সিদ্ধান্ত (Prime অনুমোদিত 2026-11-29 19:37):
 *   - U2-Q2 divider = '━' (single-line, চোখে হালকা)
 *   - U2-Q3 Read More: 1000 visible-অক্ষর / 15 লাইন (AI-উত্তরে 1500)
 *   - U2-Q4 adReply allowlist = শুধু Prime-এর নিজের ডোমেইন/চ্যানেল
 *   - U2-Q5 iOS fallback: title/body plain-টেক্সটেই তথ্য বহন করে
 *   - U2-Q6 Baileys ভার্সন-লক: EXPECTED_BAILEYS_VERSION + checkBaileysVersion()
 *   - U2-Q7 শুধু user-visible raw send formatter-পথে যাবে (F4-F8-এর কাজ)
 *
 * F8 (P4 cleanup): normalizeMarkdown() — 3টি markdown-নর্মালাইজারের
 * একক-সোর্স বাস্তবায়ন (textSanitizer.normalizeWhatsAppMarkdown +
 * chatbot.formatWhatsAppText + browserAgent ইনলাইন চেইন + callBlocker
 * এক-লাইনার); HR-divider এখন divider() (U2-Q2 '━') থেকেই আসে।
 *
 * Settings (F1-এ settings.maya.formatter আসবে): এখানে settings.maya.formatter
 * defensively পড়া হয় — ব্লক না থাকলে নিচের ডিফল্টই চলে (reporter-এর
 * getReporterConfig()-প্যাটার্ন, lib/mayaErrorReporter.js-এর মতো)।
 */

// ---------------------------------------------------------------------------
// SECTION 0 — Constants (U2-Q2 / U2-Q3 / U2-Q6)
// ---------------------------------------------------------------------------

/** U2-Q2: একক-সোর্স divider-অক্ষর (single-line)। */
const DIVIDER_CHAR = '━';
/** divider()-এর ডিফল্ট দৈর্ঘ্য ও সীমা। */
const DIVIDER_DEFAULT_LEN = 24;
const DIVIDER_MAX_LEN = 40;

/** U2-Q3: Read More থ্রেশহোল্ড (visible-অক্ষর / লাইন)। */
const DEFAULT_READ_MORE_CHARS = 1000;
const DEFAULT_READ_MORE_LINES = 15;
const DEFAULT_AI_READ_MORE_CHARS = 1500;

/** Eye-comfort সীমা (plan §3.2)। */
const MAX_EMOJI_PER_LINE = 1;
const MAX_ROWS_PER_CARD = 12;
const MAX_STYLES_PER_LINE = 2;
const MAX_VALUE_CHARS = 38;

/** adReply সীমা (plan §3.2): title ≤65, body ≤85, thumbnail ≤75KB। */
const AD_TITLE_MAX = 65;
const AD_BODY_MAX = 85;
const AD_THUMB_MAX_BYTES = 75 * 1024;

/** U2-Q6: formatter যে Baileys-ভার্সনের বিরুদ্ধে বানানো — package-lock-এর
 *  pinned ভার্সন (package.json-এ range '^v7.0.0-rc.9', lock-এ rc14)।
 *  node_modules অনুপস্থিত থাকলে installed ভার্সন জানা যায় না — সেটা
 *  checkBaileysVersion() installed:null দিয়ে জানায়, বানানো হয় না। */
const EXPECTED_BAILEYS_VERSION = '7.0.0-rc14';

/** WhatsApp Read More মার্কার — buttonEngine.js:68-এর READ_MORE-এর সমান
 *  (LRM U+200E × 4001); help.js:394-এর ব্যবহারের মতো মাঝখানে বসে। */
const READ_MORE = String.fromCharCode(8206).repeat(4001);

/** U2-Q4 allowlist — শুধু Prime-এর নিজের ডোমেইন/চ্যানেল (বাইরের লিংক নয়)। */
const AD_ALLOWLIST = [
    { host: 'prime-web.netlify.app' },
    { host: 'prime-monir.netlify.app' },
    { host: 'prime-bro.netlify.app' },
    { host: 'prime-tube-bd.firebaseapp.com' },
    { host: 'youtube.com', path: '/@pm-tech01' },
    { host: 'www.youtube.com', path: '/@pm-tech01' },
    // Media v5.0 §2 — YouTube watch links are now allowlisted: .play/.video
    // send REAL YouTube audio/video, so the externalAdReply sourceUrl is
    // the track's own watch page (not an arbitrary outside link). Only
    // /watch counts — other youtube.com paths (e.g. /@someone-else) still
    // reject. youtu.be short links are the same watch pages.
    { host: 'youtube.com', pathPrefix: '/watch' },
    { host: 'www.youtube.com', pathPrefix: '/watch' },
    { host: 'youtu.be' },
    { host: 't.me', path: '/Primemonir' },
    { host: 't.me', path: '/primemonir22' }
];

/** Composition-ক্রমের ঘোষণা (ডকুমেন্টেশন + টেস্ট-অ্যাঙ্কর)। */
const COMPOSITION_ORDER = ['formatter', 'personaScrub', 'sanitizer', 'readMore', 'send'];

const DEFAULT_FORMATTER_CONFIG = Object.freeze({
    enabled: true,
    readMoreChars: DEFAULT_READ_MORE_CHARS,
    readMoreLines: DEFAULT_READ_MORE_LINES,
    aiReadMoreChars: DEFAULT_AI_READ_MORE_CHARS,
    maxRowsPerCard: MAX_ROWS_PER_CARD,
    maxValueChars: MAX_VALUE_CHARS,
    dividerChar: DIVIDER_CHAR
});

// ---------------------------------------------------------------------------
// SECTION 1 — Config (defensive; settings.maya.formatter ব্লক, F1-এ আসবে)
// ---------------------------------------------------------------------------

let _settings = undefined; // undefined = এখনো চেষ্টা হয়নি
function _loadSettings() {
    if (_settings !== undefined) return _settings;
    try {
        const s = require('../settings');
        _settings = (s && typeof s === 'object') ? s : null;
    } catch (_) { _settings = null; }
    return _settings;
}

function _envNum(name, fallback, min, max) {
    const raw = process.env[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
}

function getFormatterConfig() {
    try {
        const out = { ...DEFAULT_FORMATTER_CONFIG };
        const settings = _loadSettings();
        const block = settings && settings.maya && settings.maya.formatter;
        if (block && typeof block === 'object') {
            for (const key of Object.keys(DEFAULT_FORMATTER_CONFIG)) {
                const v = block[key];
                if (typeof v === typeof DEFAULT_FORMATTER_CONFIG[key]) out[key] = v;
            }
        }
        // Env-override (reporter-প্যাটার্ন): স্পষ্ট env থাকলে সেটাই জেতে।
        if (process.env.MAYA_FMT_ENABLED !== undefined) {
            out.enabled = process.env.MAYA_FMT_ENABLED !== 'false' && process.env.MAYA_FMT_ENABLED !== '0';
        }
        out.readMoreChars = _envNum('MAYA_FMT_READMORE_CHARS', out.readMoreChars, 100, 3500);
        out.readMoreLines = _envNum('MAYA_FMT_READMORE_LINES', out.readMoreLines, 1, 100);
        out.aiReadMoreChars = _envNum('MAYA_FMT_AI_READMORE_CHARS', out.aiReadMoreChars, 100, 3500);
        // সীমা সবসময় সane-রেঞ্জে (ভুল settings-এও formatter ভাঙবে না)।
        out.maxRowsPerCard = Math.min(50, Math.max(1, out.maxRowsPerCard | 0 || MAX_ROWS_PER_CARD));
        out.maxValueChars = Math.min(200, Math.max(10, out.maxValueChars | 0 || MAX_VALUE_CHARS));
        if (typeof out.dividerChar !== 'string' || !out.dividerChar) out.dividerChar = DIVIDER_CHAR;
        return out;
    } catch (_) {
        return { ...DEFAULT_FORMATTER_CONFIG };
    }
}

// ---------------------------------------------------------------------------
// SECTION 2 — Visible-length + eye-comfort helpers (pure)
// ---------------------------------------------------------------------------

/** Zero-width / invisible অক্ষর (Read More গোনায় ধরা হয় না)। */
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
/** WhatsApp markdown-marker (visible-দৈর্ঘ্যে ধরা হয় না)। */
const MARKER_RE = /[*_~`]/g;
/** Emoji-কোডপয়েন্ট (pictographic + symbol রেঞ্জ; ZWJ/FE0F আলাদা ধরা হয়)। */
const EMOJI_CP_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}]|©|®|™)$/u;

/**
 * visibleLength(text): markdown-marker ও invisible-অক্ষর বাদ দিয়ে
 * দৃশ্যমান অক্ষর গোনে (code-point ভিত্তিতে — surrogate-pair emoji = 1)।
 */
function visibleLength(text) {
    try {
        const s = String(text == null ? '' : text)
            .replace(INVISIBLE_RE, '')
            .replace(MARKER_RE, '');
        return [...s].length;
    } catch (_) { return 0; }
}

/** visible-অক্ষরে কাটা (surrogate-pair নিরাপদ) + '…' জোড়া। */
function truncateVisible(text, maxChars) {
    try {
        const s = String(text == null ? '' : text);
        const cps = [...s];
        if (cps.length <= maxChars) return s;
        return cps.slice(0, Math.max(0, maxChars - 1)).join('') + '…';
    } catch (_) { return ''; }
}

/** এক লাইনে প্রথম emoji-টাই থাকে — বাড়তি emoji-কোডপয়েন্ট মুছে ফেলা হয়। */
function _enforceEmojiPerLine(line) {
    try {
        let kept = 0;
        let out = '';
        for (const ch of String(line)) {
            if (EMOJI_CP_RE.test(ch)) {
                if (kept >= MAX_EMOJI_PER_LINE) continue;
                kept++;
            }
            out += ch;
        }
        return out;
    } catch (_) { return String(line == null ? '' : line); }
}

/** এক লাইনে প্রথম 2টি style-span থাকে — বাড়তি span-এর marker খুলে দেওয়া হয়। */
function _enforceStylesPerLine(line) {
    try {
        const s = String(line);
        let kept = 0;
        return s.replace(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g, (span) => {
            if (kept < MAX_STYLES_PER_LINE) { kept++; return span; }
            return span.replace(/[*_~]/g, '');
        });
    } catch (_) { return String(line == null ? '' : line); }
}

/** এক লাইনে eye-comfort নিয়ম দুটোই প্রয়োগ (emoji + style)। */
function _comfortLine(line) {
    return _enforceStylesPerLine(_enforceEmojiPerLine(line));
}

/** টেক্সট ইতিমধ্যে ওই marker-এ মোড়া কি না (nesting ≤1-এর গার্ড)। */
function _isWrapped(s, marker) {
    return s.length >= 2 * marker.length &&
        s.startsWith(marker) && s.endsWith(marker);
}

/** wrapper: nesting ≤1 — ইতিমধ্যে মোড়া থাকলে অপরিবর্তিত ফেরত। */
function _wrap(text, marker) {
    const s = String(text == null ? '' : text);
    if (!s) return s;
    if (_isWrapped(s, marker)) return s;
    return marker + s + marker;
}

// ---------------------------------------------------------------------------
// SECTION 3 — Inline styles (bold/italic/strike/code) + blocks
// ---------------------------------------------------------------------------

function bold(text) { try { return _wrap(text, '*'); } catch (_) { return ''; } }
function italic(text) { try { return _wrap(text, '_'); } catch (_) { return ''; } }
function strike(text) { try { return _wrap(text, '~'); } catch (_) { return ''; } }

/** inline-code: ভেতরের ব্যাকটিক সরিয়ে একটাই ব্যাকটিক-জোড়া। */
function code(text) {
    try {
        const s = String(text == null ? '' : text).replace(/`/g, "'");
        if (!s) return s;
        if (_isWrapped(s, '`')) return s;
        return '`' + s + '`';
    } catch (_) { return ''; }
}

/** fenced code-block: ভেতরের ``` ভেঙে balance রক্ষা করা হয়। */
function codeBlock(text) {
    try {
        const s = String(text == null ? '' : text).replace(/```/g, "'''");
        return '```\n' + s + '\n```';
    } catch (_) { return ''; }
}

/** blockquote: প্রতি লাইনের শুরুতে '> ' (খালি লাইনেও '>')। */
function quote(text) {
    try {
        return String(text == null ? '' : text)
            .split('\n')
            .map((ln) => '> ' + _comfortLine(ln))
            .join('\n');
    } catch (_) { return ''; }
}

function bullet(items) {
    try {
        const arr = Array.isArray(items) ? items : [items];
        return arr.map((it) => '• ' + _comfortLine(String(it == null ? '' : it))).join('\n');
    } catch (_) { return ''; }
}

function numbered(items) {
    try {
        const arr = Array.isArray(items) ? items : [items];
        return arr.map((it, i) => (i + 1) + '. ' + _comfortLine(String(it == null ? '' : it))).join('\n');
    } catch (_) { return ''; }
}

/** divider(len): U2-Q2 — একটাই অক্ষর '━', ডিফল্ট 24, সর্বোচ্চ 40। */
function divider(len) {
    try {
        const cfg = getFormatterConfig();
        const n = len === undefined || len === null ? DIVIDER_DEFAULT_LEN : Math.floor(Number(len));
        const clamped = Number.isFinite(n) ? Math.min(DIVIDER_MAX_LEN, Math.max(1, n)) : DIVIDER_DEFAULT_LEN;
        return String(cfg.dividerChar || DIVIDER_CHAR).repeat(clamped);
    } catch (_) { return DIVIDER_CHAR.repeat(DIVIDER_DEFAULT_LEN); }
}

/** header: bold-শিরোনাম + divider (একটাই divider-স্টাইল)। v5.0 — len দিলে
 * সেই দৈর্ঘ্যের divider (মেনু কার্ডে 18); না দিলে ডিফল্ট 24, অপরিবর্তিত। */
function header(text, len) {
    try {
        const s = _comfortLine(String(text == null ? '' : text).trim());
        if (!s) return '';
        return bold(s) + '\n' + divider(len);
    } catch (_) { return ''; }
}

/** kv: '*key:* value' — value 38 visible-অক্ষরে কাটা (plan §3.2)। */
function kv(key, value) {
    try {
        const cfg = getFormatterConfig();
        const k = String(key == null ? '' : key).trim();
        const v = truncateVisible(String(value == null ? '' : value).trim(), cfg.maxValueChars);
        if (!k) return v;
        return _comfortLine('*' + k + ':* ' + v);
    } catch (_) { return ''; }
}
/** kvRow: kv-র alias (row-আকারে একই নিয়ম)। */
function kvRow(key, value) { try { return kv(key, value); } catch (_) { return ''; } }

/** section(title, body): header + divider + body (body-র প্রতি লাইনে comfort)। */
function section(title, body) {
    try {
        const head = header(title);
        const b = String(body == null ? '' : body)
            .split('\n').map(_comfortLine).join('\n');
        if (!head) return b;
        if (!b) return head;
        return head + '\n' + b;
    } catch (_) { return ''; }
}

/** callout(text, emoji): একটাই emoji-সহ '> ' লাইন (বাড়তি emoji কাটা হয়)। */
function callout(text, emoji) {
    try {
        const mark = typeof emoji === 'string' && emoji ? emoji : '💡';
        const line = _enforceEmojiPerLine(mark + ' ' + String(text == null ? '' : text));
        return '> ' + _enforceStylesPerLine(line);
    } catch (_) { return ''; }
}

/** footer: divider + italic ছোট লাইন (কার্ডের নিচে একটাই সোর্স)। */
function footer(text) {
    try {
        const s = _comfortLine(String(text == null ? '' : text).trim());
        if (!s) return '';
        return divider() + '\n_' + s + '_';
    } catch (_) { return ''; }
}

// ---------------------------------------------------------------------------
// SECTION 3b — Markdown normalizer (F8: একক-সোর্স — 3টি নর্মালাইজার একীভূত)
// ---------------------------------------------------------------------------

/**
 * normalizeMarkdown(text): Markdown → WhatsApp-নেটিভ টেক্সট (pure)।
 * F8-এ একীভূত 3টি নর্মালাইজারের একটাই বাস্তবায়ন:
 *   (1) lib/textSanitizer.js normalizeWhatsAppMarkdown (canonical — এখন
 *       এখানে delegate করে), (2) commands/chatbot.js formatWhatsAppText-এর
 *       ভেতরের চেইন, (3) lib/browserAgent.js-এর ইনলাইন চেইন
 *   (+ lib/callBlocker.js-এর এক-লাইনের **→* ডুপ্লিকেট)।
 * নিয়ম (sanitizer-এর canonical নিয়ম, অপরিবর্তিত):
 *   লিংক [label](url) → "label: url"; heading "# t" → "*t*";
 *   **x** → *x*, __x__ → _x_, ~~x~~ → ~x~; HR-লাইন (--- / *** / ___)
 *   → divider() (U2-Q2 '━' — একক-সোর্স; পুরোনো '─'×14 আর নয়);
 *   লাইন-শুরুর "- "/"* " → "• "।
 * code span/block ভেতরের marker ছোঁয়া হয় না (PUA-মাস্ক — sanitizer-এর
 * protectCodeBlocks-এর মতো একই কোডপয়েন্ট; sanitizeReply-তে ইতিমধ্যে
 * মাস্ক করা টেক্সটে ব্যাকটিক না থাকায় সেখানে এটি no-op)।
 * Balance করা হয় না — সেটা sanitizer-এর balanceWhatsAppMarkdown-এর
 * কাজ (composition-ক্রমে sanitizer-ধাপে চলে)।
 */
function normalizeMarkdown(text) {
    try {
        let s = String(text == null ? '' : text);
        if (!s) return s;
        const blocks = [];
        const mask = (m) => {
            blocks.push(m);
            return '\uE010C' + (blocks.length - 1) + '\uE011';
        };
        s = s.replace(/```[\s\S]*?```/g, mask);
        s = s.replace(/`[^`\n]+`/g, mask);
        s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => {
            const cleanLabel = label.trim();
            if (!cleanLabel || cleanLabel === url) return url;
            return cleanLabel + ': ' + url;
        });
        s = s.replace(/^#{1,6}\s+(.+)$/gm, (_, title) => '*' + title.replace(/\*+/g, '').trim() + '*');
        s = s.replace(/\*\*([^*\n]+?)\*\*/g, '*$1*')
            .replace(/__([^_\n]+?)__/g, '_$1_')
            .replace(/~~([^~\n]+?)~~/g, '~$1~');
        s = s.replace(/^\s*(?:---|\*\*\*|___)\s*$/gm, divider());
        s = s.replace(/^\s*[-*]\s+/gm, '• ');
        if (blocks.length) {
            s = s.replace(/\uE010C(\d+)\uE011/g, (_, idx) => blocks[Number(idx)] ?? '');
        }
        return s;
    } catch (_) {
        try { return String(text == null ? '' : text); } catch (_) { return ''; }
    }
}

// ---------------------------------------------------------------------------
// SECTION 4 — Cards & lists (≤12 সারি/কার্ড)
// ---------------------------------------------------------------------------

/**
 * card({title, rows, footer, dividerLen}): শিরোনাম + divider + সর্বোচ্চ 12 সারি
 * + footer। 12-র বেশি সারি এলে বাকিগুলো একটাই "+আরও Nটি" লাইনে মোড়া হয়
 * (তথ্য হারায় না, কার্ড ভারী হয় না)। v5.0 — dividerLen দিলে সেই দৈর্ঘ্যের
 * divider (মেনু কার্ডে 18); না দিলে ডিফল্ট 24, অপরিবর্তিত।
 */
function card(opts) {
    try {
        const o = (opts && typeof opts === 'object') ? opts : {};
        const cfg = getFormatterConfig();
        const lines = [];
        if (o.title) lines.push(header(o.title, o.dividerLen));
        const rows = Array.isArray(o.rows) ? o.rows : [];
        const shown = rows.slice(0, cfg.maxRowsPerCard);
        for (const r of shown) lines.push(_comfortLine(String(r == null ? '' : r)));
        const extra = rows.length - shown.length;
        if (extra > 0) lines.push('… +আরও ' + extra + 'টি');
        if (o.footer) lines.push(footer(o.footer));
        return lines.filter(Boolean).join('\n');
    } catch (_) { return ''; }
}

/** commandList([{cmd, desc}]): '• `.cmd` — desc', সর্বোচ্চ 12টি। */
function commandList(items) {
    try {
        const cfg = getFormatterConfig();
        const arr = Array.isArray(items) ? items : [];
        const shown = arr.slice(0, cfg.maxRowsPerCard);
        const lines = shown.map((it) => {
            const cmd = String((it && it.cmd) == null ? '' : it.cmd).trim();
            // Issue B — fake desc (empty / own name / 'কমান্ড: x') renders bare.
            const rawDesc = (it && it.desc) ? truncateVisible(String(it.desc), cfg.maxValueChars) : '';
            const desc = isFakeDesc(rawDesc, cmd) ? '' : ' — ' + rawDesc;
            return _comfortLine('• `' + cmd + '`' + desc);
        });
        const extra = arr.length - shown.length;
        if (extra > 0) lines.push('… +আরও ' + extra + 'টি');
        return lines.join('\n');
    } catch (_) { return ''; }
}

/**
 * Issue B — isFakeDesc(desc, cmd): a description is FAKE when it is empty,
 * equals its own command name (bare or dotted), or was fabricated as
 * 'কমান্ড: <name>'. (buttonEngine.js carries the same predicate for its
 * own sections — the formatter stays dependency-free, so the 3-line
 * predicate is intentionally duplicated, not imported.)
 */
function isFakeDesc(desc, cmd) {
    const d = String(desc || '').trim();
    if (!d) return true;
    if (/^কমান্ড:/.test(d)) return true;
    const bare = String(cmd || '').trim().replace(/^\./, '').split(/\s+/)[0] || '';
    if (bare && (d === bare || d === '.' + bare)) return true;
    return false;
}

// ---------------------------------------------------------------------------
// SECTION 5 — Status one-liners (একটাই emoji, plain-টেক্সট)
// ---------------------------------------------------------------------------

function error(text) { try { return '❌ ' + _comfortLine(String(text == null ? '' : text).trim()); } catch (_) { return ''; } }
function success(text) { try { return '✅ ' + _comfortLine(String(text == null ? '' : text).trim()); } catch (_) { return ''; } }
function info(text) { try { return 'ℹ️ ' + _comfortLine(String(text == null ? '' : text).trim()); } catch (_) { return ''; } }
function warn(text) { try { return '⚠️ ' + _comfortLine(String(text == null ? '' : text).trim()); } catch (_) { return ''; } }

// ---------------------------------------------------------------------------
// SECTION 6 — Read More (U2-Q3; sanitizer-এর 3500-cap-এর পরে বসে)
// ---------------------------------------------------------------------------

/**
 * shouldReadMore(text, {ai}): visible-অক্ষর > থ্রেশহোল্ড (1000; AI 1500)
 * অথবা লাইন > 15 হলে true। গোনা visibleLength()-এ — markdown-marker ও
 * invisible-অক্ষর ধরা হয় না।
 */
function shouldReadMore(text, opts) {
    try {
        const cfg = getFormatterConfig();
        const o = (opts && typeof opts === 'object') ? opts : {};
        const s = String(text == null ? '' : text);
        const charLimit = o.ai ? cfg.aiReadMoreChars : cfg.readMoreChars;
        if (visibleLength(s) > charLimit) return true;
        const lines = s.split('\n').length;
        if (lines > cfg.readMoreLines) return true;
        return false;
    } catch (_) { return false; }
}

/**
 * applyReadMore(text, {ai}): থ্রেশহোল্ড না পেরোলে টেক্সট অপরিবর্তিত
 * (byte-identical — kill-switch OFF-এর সমতুল্য)। পেরোলে প্রথমে যেটা
 * আগে আসে (অক্ষর-সীমা বা লাইন-সীমা) সেখানে কেটে READ_MORE (LRM ×4001)
 * বসিয়ে বাকিটা জুড়ে দেওয়া হয় — WhatsApp ক্লায়েন্ট সেটা collapse করে।
 * কাটার জায়গা বাক্যের থামার চিহ্নে নামানোর চেষ্টা করা হয়।
 */
/**
 * Issue G — section-boundary cut for applyReadMore: Read More must cut
 * BETWEEN sections, never mid-section. A section boundary is the gap
 * between two sections: before a section-START divider (first divider
 * of a section: at the top, after another divider, or after a blank
 * line) or after a section-END divider (the divider that closes a
 * section — its previous line is a row). The divider UNDER a section
 * title is INSIDE the section, never a boundary. Theme frames use the
 * same idea (top -> cut before, bottom -> cut after).
 * findSectionBoundaryCut returns the line index to cut BEFORE
 * (head = lines[0..cut)), or -1. `minLine` guards the cut from landing
 * inside the header card (the same 45%-of-limit rule the char path
 * already uses).
 */
function _isDividerLine(line) {
    return /^\s*━{8,}\s*$/.test(String(line || ''));
}
function _isFrameTopLine(line) {
    return String(line || '').startsWith('╭─◈');
}
function _isFrameBottomLine(line) {
    return String(line || '').startsWith('╰');
}
function _isRowLine(line) {
    const t = String(line || '').trimStart();
    // v5.0 — menu rows start with the bold number badge `*NN*` (legacy
    // backtick rows and `│`-prefixed legacy-frame rows still recognised).
    return t.startsWith('`') || t.startsWith('│') || /^\*\d{1,3}\*/.test(t);
}
function findSectionBoundaryCut(lines, maxLineIdx, minLine) {
    const min = Math.max(1, Math.floor(Number(minLine) || 0));
    let cut = -1;
    for (let i = 0; i <= maxLineIdx && i < lines.length; i++) {
        const line = lines[i];
        if (_isDividerLine(line)) {
            const prev = i > 0 ? lines[i - 1] : '';
            if (i === 0 || _isDividerLine(prev) || String(prev || '').trim() === '') {
                // Section-start divider: cut BEFORE it.
                if (i >= min) cut = i;
            } else if (_isRowLine(prev)) {
                // Section-end divider (previous line is a row): cut AFTER it.
                if (i + 1 >= min) cut = i + 1;
            }
            // Otherwise (divider under a section title): inside a
            // section, never a boundary.
        } else if (_isFrameTopLine(line)) {
            if (i >= min) cut = i;
        } else if (_isFrameBottomLine(line)) {
            if (i + 1 >= min) cut = i + 1;
        }
    }
    return cut;
}

function applyReadMore(text, opts) {
    try {
        if (!shouldReadMore(text, opts)) return String(text == null ? '' : text);
        const cfg = getFormatterConfig();
        const o = (opts && typeof opts === 'object') ? opts : {};
        const s = String(text);
        const charLimit = o.ai ? cfg.aiReadMoreChars : cfg.readMoreChars;
        const lines = s.split('\n');
        // লাইন-সীমা আগে এলে: 15 লাইনের পরে কাটা — issue G: সেকশন
        // বাউন্ডারি থাকলে সেখানে কাটো (মাঝ-সেকশনে নয়)।
        if (lines.length > cfg.readMoreLines && visibleLength(lines.slice(0, cfg.readMoreLines).join('\n')) <= charLimit) {
            const boundary = findSectionBoundaryCut(lines, cfg.readMoreLines - 1, Math.floor(cfg.readMoreLines * 0.45));
            const cutAt = boundary > 0 ? boundary : cfg.readMoreLines;
            const head = lines.slice(0, cutAt).join('\n');
            const tail = lines.slice(cutAt).join('\n');
            return head + '\n' + READ_MORE + '\n' + tail;
        }
        // অক্ষর-সীমা: visible-অক্ষরে head কাটা (marker গোনায় ধরা হয় না
        // বলে raw-অক্ষরে হাঁটতে হয় — code-point ভিত্তিতে)।
        let count = 0;
        let cutIdx = s.length;
        // নোট: INVISIBLE_RE / MARKER_RE-এ /g আছে বলে .test() stateful —
        // লুপে non-global লিটারাল ব্যবহার করা বাধ্যতামূলক।
        const INVISIBLE_SINGLE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/;
        const MARKER_SINGLE = /[*_~`]/;
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (!INVISIBLE_SINGLE.test(ch) && !MARKER_SINGLE.test(ch)) {
                // surrogate-pair-এর দ্বিতীয় half আলাদা গোনা হয় না।
                if (ch >= '\uD800' && ch <= '\uDBFF') continue;
                count++;
                if (count > charLimit) { cutIdx = i; break; }
            }
        }
        let head = s.slice(0, cutIdx);
        let tailFrom = cutIdx;
        const stops = [head.lastIndexOf('\n'), head.lastIndexOf('।'), head.lastIndexOf('. '), head.lastIndexOf(' ')];
        const stop = Math.max.apply(null, stops);
        // Tail starts where head ends — no text may be lost between them.
        if (stop > Math.floor(charLimit * 0.45)) {
            head = head.slice(0, stop + 1);
            tailFrom = stop + 1;
        }
        head = head.trimEnd();
        // Issue G — char path too: prefer a section boundary inside head
        // (kept only when it preserves >45% of the char budget).
        const headLines = head.split('\n');
        const boundary = findSectionBoundaryCut(headLines, headLines.length - 1, 0);
        if (boundary > 0) {
            const boundaryHead = headLines.slice(0, boundary).join('\n').trimEnd();
            if (visibleLength(boundaryHead) > Math.floor(charLimit * 0.45)) {
                // Raw offset of the boundary line's start in s.
                let off = 0;
                for (let i = 0; i < boundary; i++) off += headLines[i].length + 1;
                head = boundaryHead;
                tailFrom = off;
            }
        }
        return head + '\n' + READ_MORE + '\n' + s.slice(tailFrom).trimStart();
    } catch (_) {
        try { return String(text == null ? '' : text); } catch (_) { return ''; }
    }
}

// ---------------------------------------------------------------------------
// SECTION 7 — externalAdReply (canonical builder, U2-Q4 / U2-Q5)
// ---------------------------------------------------------------------------

/** thumbnail magic-byte যাচাই: JPEG / PNG / WebP (RIFF+WEBP)। */
function _isValidThumbnail(buf) {
    try {
        if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
        if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return true;
        if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return true;
        if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return true;
        return false;
    } catch (_) { return false; }
}

/** allowlist-যাচাই: https + host (+ path, যেখানে নির্দিষ্ট) মিলতে হবে। */
function _isAllowlistedUrl(urlStr) {
    try {
        const u = new URL(String(urlStr));
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        for (const rule of AD_ALLOWLIST) {
            if (host !== rule.host) continue;
            if (!rule.path && !rule.pathPrefix) return true;
            const p = u.pathname;
            // পথ হুবহু মিলতে হবে (query-স্ট্রিং pathname-এ আসে না বলে
            // '?si=…' চলবে; তবে /extra/path-এর মতো sub-path চলবে না)।
            if (rule.path && p === rule.path) return true;
            // v5.0 §2 — pathPrefix: /watch-এর নিচে যেকোনো watch-পেজ
            // (query-সহ) চলে — /watch?v=… ঠিক এটাই। '/watchabc'-এর মতো
            // lookalike নয়: হুবহু পথ বা পথ + '/' হতে হবে।
            if (rule.pathPrefix && (p === rule.pathPrefix || p.startsWith(`${rule.pathPrefix}/`))) return true;
        }
        return false;
    } catch (_) { return false; }
}

/**
 * adReply({title, body, sourceUrl, thumbnail?}):
 * একটাই canonical externalAdReply-বিল্ডার। সফল হলে
 *   { contextInfo: { externalAdReply: {...} }, fallbackText }
 * ব্যর্থ হলে null (কখনো আংশিক/অবৈধ adReply পাঠানো হয় না)।
 *   - title ≤65 / body ≤85 (বাড়তি '…' দিয়ে কাটা — কখনো সীমা ছাড়ায় না)
 *   - sourceUrl: শুধু https + U2-Q4 allowlist (বাইরে হলে null)
 *   - thumbnail: Buffer, magic-valid, ≤75KB (অবৈধ/বড় হলে null)
 *   - thumbnailUrl FORBIDDEN: opts-এ থাকলেই null
 *   - U2-Q5: fallbackText = plain title + body — iOS-এ adReply না
 *     দেখালেও তথ্য হারায় না (title/body-তে কখনো markdown নেই)।
 */
function adReply(opts) {
    try {
        const o = (opts && typeof opts === 'object') ? opts : {};
        if (o.thumbnailUrl !== undefined && o.thumbnailUrl !== null && o.thumbnailUrl !== '') return null;
        const title = truncateVisible(String(o.title == null ? '' : o.title).trim(), AD_TITLE_MAX);
        const body = truncateVisible(String(o.body == null ? '' : o.body).trim(), AD_BODY_MAX);
        if (!title || !body) return null;
        if (!o.sourceUrl || !_isAllowlistedUrl(o.sourceUrl)) return null;
        const ad = {
            title: title,
            body: body,
            mediaType: 1,
            sourceUrl: String(o.sourceUrl),
            renderLargerThumbnail: false
        };
        if (o.thumbnail !== undefined && o.thumbnail !== null) {
            if (!_isValidThumbnail(o.thumbnail)) return null;
            if (o.thumbnail.length > AD_THUMB_MAX_BYTES) return null;
            ad.thumbnail = o.thumbnail;
        }
        return {
            contextInfo: { externalAdReply: ad },
            // U2-Q5 iOS fallback: plain-টেক্সটে একই তথ্য (markdown-মুক্ত)।
            fallbackText: title + ' — ' + body
        };
    } catch (_) { return null; }
}

// ---------------------------------------------------------------------------
// SECTION 8 — realQuote (U2-Q1: শুধু আসল message থেকে, কখনো synthetic নয়)
// ---------------------------------------------------------------------------

/**
 * realQuote(message): আসল WhatsApp message-অবজেক্ট থেকে quote বানায়।
 * আসল message না থাকলে (key/message অনুপস্থিত) null — synthetic quote
 * (যেমন 0@s.whatsapp.net / status@broadcast দিয়ে বানানো) কখনো নয়।
 * শুধু key-র নিরাপদ ফিল্ড + message কপি করা হয়।
 */
function realQuote(message) {
    try {
        const m = (message && typeof message === 'object') ? message : null;
        if (!m) return null;
        const key = (m.key && typeof m.key === 'object') ? m.key : null;
        if (!key || typeof key.remoteJid !== 'string' || !key.remoteJid) return null;
        // পুরোনো synthetic-quote-এর চিহ্ন (0@s.whatsapp.net /
        // status@broadcast) থাকলে সেটা আসল message নয় — প্রত্যাখ্যান।
        if (key.remoteJid === 'status@broadcast') return null;
        if (typeof key.participant === 'string' && key.participant === '0@s.whatsapp.net') return null;
        if (!m.message || typeof m.message !== 'object' || Object.keys(m.message).length === 0) return null;
        const safeKey = { remoteJid: key.remoteJid };
        if (typeof key.id === 'string' && key.id) safeKey.id = key.id;
        if (typeof key.fromMe === 'boolean') safeKey.fromMe = key.fromMe;
        if (typeof key.participant === 'string' && key.participant) safeKey.participant = key.participant;
        return { key: safeKey, message: m.message };
    } catch (_) { return null; }
}

// ---------------------------------------------------------------------------
// SECTION 9 — Baileys version check + lock (U2-Q6)
// ---------------------------------------------------------------------------

function _readJsonQuiet(file) {
    try {
        const fs = require('fs');
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (_) { return null; }
}

/**
 * getBaileysVersion(): work-ডির থেকে নির্ধারণযোগ্য ভার্সন-তথ্য।
 *   declared: package.json-এর range (যেমন ^v7.0.0-rc.9)
 *   locked:   package-lock.json-এর pinned ভার্সন (যেমন 7.0.0-rc14)
 *   installed: node_modules-এর আসল ভার্সন — node_modules না থাকলে null
 *     (অজানা; বানানো হয় না — রিপোর্টে plainly জানাতে হবে)
 */
function getBaileysVersion() {
    try {
        const path = require('path');
        const root = path.join(__dirname, '..');
        const pkg = _readJsonQuiet(path.join(root, 'package.json'));
        const lock = _readJsonQuiet(path.join(root, 'package-lock.json'));
        const installedPkg = _readJsonQuiet(path.join(root, 'node_modules', '@whiskeysockets', 'baileys', 'package.json'));
        const declared = (pkg && pkg.dependencies && pkg.dependencies['@whiskeysockets/baileys']) || null;
        const locked = (lock && lock.packages && lock.packages['node_modules/@whiskeysockets/baileys'] &&
            lock.packages['node_modules/@whiskeysockets/baileys'].version) ||
            (lock && lock.dependencies && lock.dependencies['@whiskeysockets/baileys'] &&
            lock.dependencies['@whiskeysockets/baileys'].version) || null;
        return {
            expected: EXPECTED_BAILEYS_VERSION,
            declared: declared,
            locked: locked,
            installed: (installedPkg && installedPkg.version) || null,
            installedSource: installedPkg ? 'node_modules/@whiskeysockets/baileys/package.json' : null
        };
    } catch (_) {
        return { expected: EXPECTED_BAILEYS_VERSION, declared: null, locked: null, installed: null, installedSource: null };
    }
}

/**
 * checkBaileysVersion(): "লক" — lockfile-এর pinned ভার্সন expected-এর
 * সাথে না মিললে ok:false (জোরে ব্যর্থ হয়, ভার্সন-নম্বরসহ)।
 * installed জানা গেলে সেটাও expected-এর সাথে মিলতে হবে; installed
 * অজানা (node_modules অনুপস্থিত) হলে installedOk:null — ওই পা-টা
 * অযাচাইকৃত থাকে, lock-পা-টাই সত্যের উৎস।
 */
function checkBaileysVersion() {
    try {
        const v = getBaileysVersion();
        const lockOk = v.locked === v.expected;
        const installedOk = v.installed === null ? null : (v.installed === v.expected);
        return {
            ok: lockOk && installedOk !== false,
            expected: v.expected,
            declared: v.declared,
            locked: v.locked,
            installed: v.installed,
            installedSource: v.installedSource,
            lockOk: lockOk,
            installedOk: installedOk
        };
    } catch (err) {
        return { ok: false, expected: EXPECTED_BAILEYS_VERSION, declared: null, locked: null, installed: null, installedSource: null, lockOk: false, installedOk: null, error: String((err && err.message) || err) };
    }
}

// ---------------------------------------------------------------------------
// SECTION 10 — Exports (never-throw: প্রতিটি ফাংশন নিজে try/catch-এ)
// ---------------------------------------------------------------------------

module.exports = {
    // constants
    DIVIDER_CHAR,
    DIVIDER_DEFAULT_LEN,
    DIVIDER_MAX_LEN,
    DEFAULT_READ_MORE_CHARS,
    DEFAULT_READ_MORE_LINES,
    DEFAULT_AI_READ_MORE_CHARS,
    MAX_EMOJI_PER_LINE,
    MAX_ROWS_PER_CARD,
    MAX_STYLES_PER_LINE,
    MAX_VALUE_CHARS,
    AD_TITLE_MAX,
    AD_BODY_MAX,
    AD_THUMB_MAX_BYTES,
    EXPECTED_BAILEYS_VERSION,
    READ_MORE,
    AD_ALLOWLIST,
    COMPOSITION_ORDER,
    DEFAULT_FORMATTER_CONFIG,
    // config
    getFormatterConfig,
    // visible-length
    visibleLength,
    truncateVisible,
    // inline + blocks
    bold,
    italic,
    strike,
    code,
    codeBlock,
    quote,
    bullet,
    numbered,
    divider,
    header,
    kv,
    kvRow,
    section,
    callout,
    footer,
    // markdown normalizer (F8: একক-সোর্স)
    normalizeMarkdown,
    // cards & lists
    card,
    commandList,
    isFakeDesc,
    findSectionBoundaryCut,
    // status
    error,
    success,
    info,
    warn,
    // Read More
    shouldReadMore,
    applyReadMore,
    // adReply / quote
    adReply,
    realQuote,
    // Baileys lock (U2-Q6)
    getBaileysVersion,
    checkBaileysVersion
};
