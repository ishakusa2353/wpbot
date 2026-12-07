'use strict';
/**
 * PRIME MONIR • Maya v1.0.0 ULTRA — error sanitizer (v5.5-A §1).
 *
 * Raw `err.message` must NEVER reach the chat: it can carry absolute
 * paths, URLs with query strings, JSON blobs (`{"protocol": "https:"}`
 * shapes), cut brackets, stack traces and long tokens. The user sees
 * a stable code + ONE Bengali line + (when known) one tip; the full
 * error goes only to the structured server log.
 *
 * Shape:
 *   sanitizeError(err) → { code, reason, tip }
 *     code   — stable short code (TIMEOUT / NOT_FOUND / RATE_LIMIT /
 *              NETWORK / TOO_BIG / ABORTED / DOWNLOAD_FAILED / UNKNOWN)
 *     reason — one Bengali line, no paths/URLs/JSON/stack/tokens
 *     tip    — one Bengali hint, or '' when nothing useful exists
 *   userErrorText(err, headline) → full chat text (headline kept by
 *     the caller; reason + tip appended, never the raw message)
 *   sanitizeForChat(text) → scrubbed plain text (paths → [পথ],
 *     URLs → [লিংক], JSON → [ডেটা], stack lines dropped, long
 *     tokens → [কোড])
 *   logError(tag, err) → one structured console line (code + kind +
 *     redacted short reason) — the only place raw errors are logged
 *     from chat-facing paths.
 */

const KIND_CODES = {
    timeout: 'TIMEOUT',
    gone: 'NOT_FOUND',
    limit: 'RATE_LIMIT',
    dns: 'NETWORK',
    network: 'NETWORK',
    'no-url': 'DOWNLOAD_FAILED',
    unknown: 'DOWNLOAD_FAILED',
};

const KIND_REASON = {
    timeout: 'সার্ভার সময়মতো সাড়া দেয়নি',
    gone: 'ফাইলটি আর সার্ভারে নেই',
    limit: 'সার্ভার এখন ব্যস্ত (সীমা শেষ)',
    dns: 'সার্ভারের ঠিকানা পাওয়া যায়নি',
    network: 'সংযোগ করা যায়নি — নেটওয়ার্ক দেখো',
    'no-url': 'ডাউনলোড লিংক পাওয়া যায়নি',
    unknown: 'ডাউনলোড করা যায়নি',
};

const KIND_TIP = {
    timeout: 'একটু পরে আবার চেষ্টা করো।',
    gone: 'অন্য নামে খুঁজে দেখো।',
    limit: 'কয়েক মিনিট পরে আবার চেষ্টা করো।',
    dns: 'নেটওয়ার্ক ঠিক আছে কি না দেখো।',
    network: 'নেটওয়ার্ক ঠিক আছে কি না দেখো।',
    'no-url': 'অন্য নামে খুঁজে দেখো।',
    unknown: 'একটু পরে আবার চেষ্টা করো।',
};

// Classify like lib/mediaProviders.classifyError (same regexes, kept
// local so this module stays dependency-free and importable anywhere).
function classifyKind(err) {
    const m = String(err?.message || err || '').trim().toLowerCase();
    if (/enotfound|eai_again|getaddrinfo|dns|failed to resolve|name not resolved/.test(m)) return 'dns';
    if (/402|payment required|deployment_disabled/.test(m)) return 'gone';
    if (/404|deployment_not_found|not found|gone/.test(m)) return 'gone';
    if (/429|402|rate ?limit|quota|too many requests|403|forbidden/.test(m)) return 'limit';
    if (/timeout|timedout|timed out|etimeout|etimedout|abort/.test(m)) return 'timeout';
    if (/econnrefused|econnreset|econnaborted|eai_|econn|network|socket hang up|empty reply|52\b/.test(m)) return 'network';
    if (/no valid .*url|no download|returned no/.test(m)) return 'no-url';
    return 'unknown';
}

function codeOf(err) {
    if (err && typeof err.code === 'string') {
        const c = err.code.toUpperCase();
        if (/TIMEOUT|TIMEDOUT/.test(c)) return 'TIMEOUT';
        if (/WATCHDOG/.test(c)) return 'WATCHDOG_ABORT';
        if (/ABORT/.test(c)) return 'ABORTED';
        if (/TOO_BIG|OVERFLOW/.test(c)) return 'TOO_BIG';
        if (/MAGIC_BYTE/.test(c)) return 'NOT_APK';
        if (/DISK_FULL/.test(c)) return 'DISK_FULL';
        if (/^[A-Z][A-Z0-9_]{2,24}$/.test(c)) return c;
    }
    return KIND_CODES[classifyKind(err)] || 'DOWNLOAD_FAILED';
}

/** Cut to maxChars without ending mid-word (never mid-paren either). */
function truncateClean(text, maxChars) {
    let s = String(text || '').replace(/\s+/g, ' ').trim();
    const max = Math.max(10, Math.floor(Number(maxChars) || 140));
    if (s.length <= max) return s;
    let cut = s.slice(0, max);
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > Math.floor(max * 0.5)) cut = cut.slice(0, lastSpace);
    let open = 0;
    for (const ch of cut) {
        if (ch === '(') open++;
        else if (ch === ')') open--;
    }
    while (open > 0) {
        const idx = cut.lastIndexOf('(');
        if (idx < 0) break;
        cut = cut.slice(0, idx).trimEnd();
        open--;
    }
    return cut;
}

/**
 * Scrub free text for the chat: no URLs, no absolute paths, no JSON
 * blobs, no stack-trace lines, no long opaque tokens. Returns plain
 * text (possibly '' — callers must fall back to a generic reason).
 */
function sanitizeForChat(text) {
    let s = String(text || '');
    // Stack traces first (whole lines starting with "at " / "Error:").
    s = s.split('\n').filter((line) => !/^\s*(at\s+|Error:)/.test(line)).join(' ');
    // JSON blobs (object/array literals) — never show raw JSON to chat.
    s = s.replace(/\{[^{}]*\}/g, '[ডেটা]').replace(/\[[^\[\]]*\]/g, (m) => (/[{\":]/.test(m) ? '[ডেটা]' : m));
    // URLs (with or without scheme) → [লিংক].
    s = s.replace(/https?:\/\/[^\s'")]+/gi, '[লিংক]').replace(/(^|[\s'"])(www\.|[\w-]+\.(?:com|net|org|io|app|dev|me|bd|co|xyz|top|info|online|site|fun|live|tv|cc)\b)[^\s'")]*/gi, '$1[লিংক]');
    // Absolute / Windows paths → [পথ].
    s = s.replace(/(?:\/[A-Za-z0-9._-]+){2,}/g, '[পথ]').replace(/[A-Za-z]:\[^\s'"]+/g, '[পথ]');
    // Long opaque tokens (hex/base64-ish, 24+ chars) → [কোড].
    s = s.replace(/[A-Za-z0-9_\-+/=]{24,}/g, '[কোড]');
    // Cut-bracket safety: drop a trailing unbalanced '(' tail.
    s = s.replace(/\(\s*[^)]*$/, '').trim();
    return truncateClean(s, 140);
}

function sanitizeError(err) {
    const kind = classifyKind(err);
    const code = codeOf(err);
    let reason = KIND_REASON[kind] || KIND_REASON.unknown;
    // A short, already-clean message may ride along — but ONLY when it
    // survives the scrub with real words left (paths/JSON/URLs never do).
    if (err && typeof err.message === 'string') {
        const cleaned = sanitizeForChat(err.message);
        // Only reuse the cleaned text when it is a plain short Bengali
        // sentence — never when it still carries markup/JSON/URLs.
        if (cleaned && cleaned.length >= 4 && !/^\[|^❌|^\*|^\d+$/.test(cleaned)
            && !/[<>{}[\]"'`]/.test(cleaned) && !/\[লিংক\]|\[পথ\]|\[ডেটা\]|\[কোড\]/.test(cleaned)) {
            // Prefer the mapped Bengali reason when the raw text is
            // English/technical; keep the cleaned text only when it is
            // already a short Bengali sentence (user-facing by origin).
            if (/[\u0980-\u09FF]/.test(cleaned)) reason = cleaned;
        }
    }
    if (code === 'TOO_BIG') reason = 'ফাইলটি অনেক বড় — সীমার বেশি';
    if (code === 'DISK_FULL') reason = 'সার্ভারের ডিস্কে জায়গা কম';
    if (code === 'NOT_APK') reason = 'সার্ভার APK-এর বদলে ভুল ফাইল পাঠিয়েছে';
    if (code === 'ABORTED') reason = 'ডাউনলোড মাঝপথে থামানো হয়েছে';
    // VV-FIX D7 — কী-না-থাকার এরর: 'একটু পরে আবার চেষ্টা করো' মিথ্যা
    // আশা দেয় (কী না থাকলে পরে চেষ্টা করেও লাভ নেই)।
    let tip = KIND_TIP[kind] || '';
    if (code === 'VV_KEY_MISSING') tip = 'প্রেরককে নতুন করে পাঠাতে বলো।';
    return { code, reason, tip };
}

/**
 * Full chat text: the caller's headline is kept verbatim (it is already
 * Bengali + safe); the reason + tip come from the sanitizer only.
 * Never includes err.message, err.stack, paths, URLs or JSON.
 */
function userErrorText(err, headline) {
    const head = String(headline || '❌ সমস্যা হয়েছে').trim();
    const { reason, tip } = sanitizeError(err);
    const lines = [head, `• কারণ: ${reason}`];
    if (tip) lines.push(`• টিপস: ${tip}`);
    return lines.join('\n');
}

/** One structured log line: code + kind + redacted reason (no raw text). */
function logError(tag, err) {
    const { code, reason } = sanitizeError(err);
    const line = `[${String(tag || 'ERR')}] code=${code} reason=${reason}`;
    try { console.error(line); } catch {}
    return line;
}

module.exports = {
    classifyKind,
    codeOf,
    sanitizeForChat,
    sanitizeError,
    userErrorText,
    logError,
    truncateClean,
};
