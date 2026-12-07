'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A5 — shared size/quality gate
 * (SIZE-ROOT-CAUSE-AUDIT-2026-12-03 §8 G0–G6).
 *
 * ONE place that answers "is this delivery safe to start, and at what
 * size/quality?" — called by ALL delivery paths (repo-zip, APK, video,
 * audio). Before A5 every path had its own caps, its own MB definition
 * and its own failure message, and the live 2026-12-03 tests proved
 * each of them wrong in a different way:
 *   - preflight size 0 was treated as "small" (repo.size from the
 *     GitHub API was kept by toRepo() and then thrown away);
 *   - Tier 2 (450MB–1.8GB) downloaded with NO confirmation;
 *   - a 14 MB "Free Fire" (actually Storm Arena) wore a hardcoded
 *     VERIFIED label; a 329 kbps MP3 sailed past a floor-only gate;
 *   - a 15.6 MB video came back as 54.4 MB and nobody compared.
 *
 * G0 — ONE MB definition: decimal SI everywhere (1 MB = 1,000,000 B).
 * G1 — size known BEFORE the first byte (HEAD content-length OR API
 *      metadata OR yt-dlp -J filesize); unknown size is an "unknown"
 *      tier, NEVER 0/small; an unknown-size blind stream is capped.
 * G2 — ONE tier table (Prime 2026-12-03 23:46 — হ্যাঁ/না confirmation
 *      card; this OVERRIDES the audit's text-only ask):
 *        ≤100 MB            → auto, no card
 *        100–500 MB         → confirm card ("একশো এমবির বেশি সাইজ…")
 *        500 MB–1.8 GB      → same card, stronger wording
 *                             ("পাঁচশো এমবির বেশি সাইজ…")
 *        >1.8 GB            → link-card only, never downloaded
 * G3 — quality ceilings, not biggest: per-quality video bitrate
 *      ceiling (360p ≤ ~800 kbps); ffmpeg re-encode size comparison
 *      (output >2× input → keep the original); audio MAX 128 kbps
 *      next to the existing MIN 64 kbps; APK version mandatory on the
 *      card and the file's own identity printed on it.
 * G4 — honest labels: "VERIFIED" only when a real check ran, else
 *      source name + "যাচাই হয়নি"; progress total may decrease to
 *      the real final size (never only grow).
 * G5 — declared-vs-actual size mismatch 2×+ → stop/ask.
 * G6 — in-stream received-vs-expected comparison: >10% over the
 *      expected size aborts early (not at the 1.8 GB hard-kill);
 *      `received > total` is accepted only when the excess is ≤10%
 *      (stale preflight), never blindly.
 *
 * Step-specific failures: the gate throws errors whose .code names
 * the step (SIZE_CONFIRM_NEEDED / SIZE_DRIFT / SIZE_UNKNOWN_CAP /
 * SIZE_MISMATCH), never one generic message for preflight, download
 * and send.
 *
 * No new commands, no pins touched. Pure functions + the confirm-card
 * sender; the pending-confirm store lives in lib/sizeConfirmStore.js
 * (apkAskStore pattern — TTL, asker isolation, stanzaId match).
 */

const MB = 1000000;
const GB = 1000000000;

// G2 tier boundaries (decimal SI).
const AUTO_MAX_BYTES = 100 * MB;
const STRONG_CONFIRM_BYTES = 500 * MB;
const HARD_MAX_BYTES = 1800 * MB; // 1.8 GB — above this, link-only.
// G1 — an unknown-size stream may run blind for at most this many
// bytes; past it the download stops instead of running to 1.8 GB.
const UNKNOWN_SIZE_STREAM_CAP_BYTES = 25 * MB;
// G6 — in-stream / end-gate drift tolerance.
const SIZE_DRIFT_PCT = 10;
// G5 — declared-vs-actual mismatch ratio.
const DECLARED_ACTUAL_MISMATCH_RATIO = 2;
// G3 — re-encode output growth ratio (output >2× input → keep input).
const REENCODE_GROWTH_RATIO = 2;
// G3 — audio bitrate window (kbps): floor from U14, ceiling new in A5.
const MIN_AUDIO_BITRATE_KBPS = 64;
const MAX_AUDIO_BITRATE_KBPS = 128;
// G3 — video bitrate ceilings (kbps, video stream only): a 360p file
// has no business carrying more than ~800 kbps of video.
const VIDEO_BITRATE_CEILING_KBPS = Object.freeze({
    '360p': 800,
    '480p': 1200,
    '720p': 2500,
    '1080p': 4500,
    '1440p': 8000,
});

/**
 * G0 — the ONE size formatter: decimal SI, 1 MB = 1,000,000 B.
 * 163,400,000 B → '163.4 MB'. (The old MiB fmtSize / sizeMbText
 * divided by 1,048,576 and printed '155.8 MB' for the same file —
 * that 4.8% disagreement is exactly what Prime caught live.)
 */
function fmtSizeDecimal(bytes) {
    const n = Number(bytes) || 0;
    if (n >= GB) return `${(n / GB).toFixed(2)} GB`;
    if (n >= MB) return `${(n / MB).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

/**
 * G2 — the one tier table. Returns 'unknown' | 'auto' | 'confirm' |
 * 'confirm-strong' | 'link-only'. Unknown (null/0/negative) is its
 * own tier — the old `tierFor(0) = 1` equation is dead.
 */
function tierFor(sizeBytes) {
    const n = Number(sizeBytes) || 0;
    if (!(n > 0)) return 'unknown';
    if (n <= AUTO_MAX_BYTES) return 'auto';
    if (n <= STRONG_CONFIRM_BYTES) return 'confirm';
    if (n <= HARD_MAX_BYTES) return 'confirm-strong';
    return 'link-only';
}

/**
 * G2 — decide whether a delivery of `sizeBytes` may start.
 * `confirmed` = the asker already tapped হ্যাঁ on this ask (the
 * resume path). A confirmation bypasses the confirm tier but NEVER
 * the link-only tier, and never the unknown tier.
 * Returns { action, tier, strong, sizeBytes, unknown, confirmed }.
 */
function decideDownload({ sizeBytes, confirmed = false } = {}) {
    const n = Number(sizeBytes) || 0;
    const tier = tierFor(n);
    if (tier === 'link-only') {
        return { action: 'link-only', tier, strong: false, sizeBytes: n, unknown: false, confirmed: false };
    }
    if (tier === 'unknown') {
        return { action: 'unknown', tier, strong: false, sizeBytes: 0, unknown: true, confirmed: false };
    }
    if (confirmed) {
        return { action: 'auto', tier, strong: tier === 'confirm-strong', sizeBytes: n, unknown: false, confirmed: true };
    }
    if (tier === 'auto') {
        return { action: 'auto', tier, strong: false, sizeBytes: n, unknown: false, confirmed: false };
    }
    return { action: 'confirm', tier, strong: tier === 'confirm-strong', sizeBytes: n, unknown: false, confirmed: false };
}

/**
 * G6 — in-stream / end-gate drift check. `expected` is the size the
 * download was started with (preflight / content-length). Returns
 * null when fine, or { code: 'SIZE_DRIFT', received, expected, pct }
 * when received exceeds expected by more than SIZE_DRIFT_PCT —
 * abort early, do not wait for the 1.8 GB hard-kill. An excess of
 * ≤10% is a stale preflight and is accepted (old behaviour kept).
 */
function checkDrift({ received, expected } = {}) {
    const exp = Number(expected) || 0;
    const rec = Number(received) || 0;
    if (!(exp > 0) || !(rec > 0)) return null;
    if (rec <= exp) return null;
    const pct = ((rec - exp) / exp) * 100;
    if (pct <= SIZE_DRIFT_PCT) return null;
    return { code: 'SIZE_DRIFT', received: rec, expected: exp, pct: Math.round(pct * 10) / 10 };
}

/**
 * G5 — declared-vs-actual comparison (probe estimate vs final file,
 * or cross-source sizes). Returns null when the two agree within the
 * ratio, or { code: 'SIZE_MISMATCH', declared, actual, ratio } when
 * the actual size is 2×+ the declared one (or the declared is 2×+
 * the actual — a lie in either direction stops the delivery).
 */
function checkDeclaredVsActual({ declared, actual } = {}) {
    const d = Number(declared) || 0;
    const a = Number(actual) || 0;
    if (!(d > 0) || !(a > 0)) return null;
    if (a >= d * DECLARED_ACTUAL_MISMATCH_RATIO || d >= a * DECLARED_ACTUAL_MISMATCH_RATIO) {
        return { code: 'SIZE_MISMATCH', declared: d, actual: a, ratio: Math.round((Math.max(a, d) / Math.min(a, d)) * 10) / 10 };
    }
    return null;
}

/**
 * G3 — re-encode growth check (ffmpeg toWhatsAppMp4 before/after).
 * Returns { grew2x, ratio } — grew2x true when the output is more
 * than REENCODE_GROWTH_RATIO× the input (live: 15.6 MB → 54.4 MB
 * = 3.5×). The caller keeps the ORIGINAL file then, never the
 * bloated re-encode.
 */
function checkReencodeGrowth({ beforeBytes, afterBytes } = {}) {
    const before = Number(beforeBytes) || 0;
    const after = Number(afterBytes) || 0;
    if (!(before > 0) || !(after > 0)) return { grew2x: false, ratio: 0 };
    const ratio = after / before;
    return { grew2x: ratio > REENCODE_GROWTH_RATIO, ratio: Math.round(ratio * 10) / 10 };
}

/** G3 — video bitrate ceiling (kbps) for a requested quality. */
function videoBitrateCeilingKbps(quality) {
    const q = String(quality || '').trim().toLowerCase();
    const key = /^(360|480|720|1080|1440)p?$/.test(q) ? (q.endsWith('p') ? q : `${q}p`) : '720p';
    return VIDEO_BITRATE_CEILING_KBPS[key] || VIDEO_BITRATE_CEILING_KBPS['720p'];
}

/**
 * G4 — honest trust label for an APK card. `verified` is true ONLY
 * when a real check ran (split/OBB check on real data + a version
 * to match against — the caller decides, this only renders it).
 * Anything else prints the source name + "যাচাই হয়নি" — never a
 * bare "Verified" the code did not earn.
 */
function trustLabel({ version = '', source = '', splitChecked = false } = {}) {
    const hasVersion = String(version || '').trim().length > 0;
    if (hasVersion && splitChecked === true) return 'Verified';
    const src = String(source || '').trim() || 'সোর্স';
    return `${src} • যাচাই হয়নি`;
}

/**
 * G2 — the confirmation card (Prime's words, 2026-12-03 23:46).
 * Two quick_reply chips — "হ্যাঁ" / "না" — premium small style
 * (short labels, one icon each, no ↩, no ALL-CAPS; 2 chips fit the
 * 3-chip rule). `askId` comes from sizeConfirmStore.registerConfirm.
 * Returns { text, buttons } — the caller sends it with
 * sock.sendMessage(chatId, { text, buttons }, { quoted: message }).
 */
function buildConfirmCard({ label = '', source = '', sizeBytes = 0, strong = false, askId = '' } = {}) {
    const size = fmtSizeDecimal(sizeBytes);
    const head = strong
        ? '⚠️ পাঁচশো এমবির বেশি সাইজ — অনেক বড় ফাইল! আপনি কি সত্যি ডাউনলোড করতে চাচ্ছেন?'
        : '⚠️ একশো এমবির বেশি সাইজ, আপনি কি সত্যি ডাউনলোড করতে চাচ্ছেন?';
    const text = [
        head,
        '',
        `📦 ${String(label || 'ফাইল')}`,
        `📏 সাইজ: ${size}`,
        `🔗 সোর্স: ${String(source || 'অজানা')}`,
        '',
        'হ্যাঁ চাপলে ডাউনলোড শুরু হবে, না চাপলে বাতিল হবে। (৫ মিনিটের মধ্যে উত্তর দাও)',
    ].join('\n');
    return {
        text,
        buttons: [
            { text: '✅ হ্যাঁ', id: `.sizeconfirm yes ${String(askId || '')}`.trim(), type: 'quick_reply' },
            { text: '❌ না', id: `.sizeconfirm no ${String(askId || '')}`.trim(), type: 'quick_reply' },
        ],
    };
}

/**
 * G2/G5/G6 — step-named failure. `resume` is the serializable
 * descriptor the confirm-store keeps so main.js can resume the exact
 * download after a হ্যাঁ tap: { kind: 'sgit'|'apk'|'video'|'audio',
 * ...kind-specific args }. The command that hits the gate throws
 * this; its catch sends the card via sendConfirmCard() below.
 */
function sizeConfirmError({ kind = '', label = '', source = '', sizeBytes = 0, strong = false, resume = null } = {}) {
    const err = new Error(
        strong
            ? `পাঁচশো এমবির বেশি সাইজ (${fmtSizeDecimal(sizeBytes)}) — নিশ্চিতকরণ দরকার`
            : `একশো এমবির বেশি সাইজ (${fmtSizeDecimal(sizeBytes)}) — নিশ্চিতকরণ দরকার`
    );
    err.code = 'SIZE_CONFIRM_NEEDED';
    err.sizeGate = { kind, label, source, sizeBytes: Number(sizeBytes) || 0, tier: tierFor(Number(sizeBytes) || 0), strong: Boolean(strong), resume: resume || null };
    return err;
}

/**
 * G2 — send the confirmation card for a SIZE_CONFIRM_NEEDED error
 * and register the pending ask. Mirrors the A1.3 ambiguous-ask flow
 * (send first, register with the sent stanzaId — here the askId must
 * exist BEFORE sending because it rides in the button ids, so the
 * ask is registered first with stanzaId null and updated after).
 * Returns the store entry, or null when the store/card cannot be
 * built (caller then falls back to its generic failure message).
 */
async function sendConfirmCard(sock, chatId, message, err) {
    let store = null;
    try { store = require('../sizeConfirmStore'); } catch { store = null; }
    const gate = err?.sizeGate || null;
    if (!store || !gate || !sock || typeof sock.sendMessage !== 'function') return null;
    let senderJid = '';
    try {
        senderJid = (message?.key?.fromMe)
            ? (sock.user?.id || '')
            : (message?.key?.participant || message?.key?.remoteJid || '');
    } catch { senderJid = ''; }
    let entry = null;
    try {
        entry = store.registerConfirm({
            chatJid: chatId,
            senderJid,
            kind: gate.kind,
            label: gate.label,
            source: gate.source,
            sizeBytes: gate.sizeBytes,
            strong: gate.strong,
            resume: gate.resume,
            stanzaId: null,
        });
    } catch { return null; }
    if (!entry?.id) return null;
    const card = buildConfirmCard({
        label: gate.label, source: gate.source, sizeBytes: gate.sizeBytes, strong: gate.strong, askId: entry.id,
    });
    let sent = null;
    try {
        sent = await sock.sendMessage(chatId, { text: card.text, buttons: card.buttons }, { quoted: message });
    } catch {
        try { store.cancelConfirm?.(entry.id); } catch {}
        return null;
    }
    try {
        if (sent?.key?.id) store.setStanzaId(entry.id, sent.key.id);
    } catch {}
    try { console.log(`[sizeGate] confirm card sent kind=${gate.kind} size=${gate.sizeBytes} strong=${gate.strong} askId=${entry.id}`); } catch {}
    return entry;
}

module.exports = {
    MB,
    GB,
    AUTO_MAX_BYTES,
    STRONG_CONFIRM_BYTES,
    HARD_MAX_BYTES,
    UNKNOWN_SIZE_STREAM_CAP_BYTES,
    SIZE_DRIFT_PCT,
    DECLARED_ACTUAL_MISMATCH_RATIO,
    REENCODE_GROWTH_RATIO,
    MIN_AUDIO_BITRATE_KBPS,
    MAX_AUDIO_BITRATE_KBPS,
    VIDEO_BITRATE_CEILING_KBPS,
    fmtSizeDecimal,
    tierFor,
    decideDownload,
    checkDrift,
    checkDeclaredVsActual,
    checkReencodeGrowth,
    videoBitrateCeilingKbps,
    trustLabel,
    buildConfirmCard,
    sizeConfirmError,
    sendConfirmCard,
};
