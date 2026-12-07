'use strict';
/**
 * PRIME MONIR • Maya v5.0 §6 — Bengali double-suffix (classifier) hygiene guard.
 *
 * Problem (Phase 0, verified in code): no code mechanism produces
 * "ছবিটাটা" / "দুটোটাটা" — it is a model-generation artifact that nothing
 * on the reply path corrects. The prompt style block constrains emoji,
 * pronouns, দাঁড়ি, LaTeX and Devanagari but says nothing about single use
 * of টা/টি/গুলো, and second-pass rewrites (persona rewrite, Banglish
 * rewrite) can re-introduce doubling. So this deterministic guard runs
 * LAST, after all rewrites:
 *   - lib/mayaCore.js sanitizeHumanReply (final step, choke point),
 *   - lib/aiOrchestrator.js stripReasoningArtifacts (provider level),
 *   - commands/chatbot.js runChatProcessing (final dedup before send).
 *
 * Pure module: zero dependencies, no I/O, no settings. Safe to require
 * from any reply-path module (no circular-require risk).
 *
 * Known limits (honest, by design — see final report):
 *   - A stem that itself ends in the classifier + one classifier looks
 *     identical to a doubled classifier ("কাটা"+"টা" = "কাটাটা",
 *     "ছুটি"+"টি" = "ছুটিটি") and IS collapsed. Real Bengali words of
 *     that shape are rare in Maya's replies; the specified shapes win.
 *   - A doubled suffix followed immediately by more Bengali letters
 *     (e.g. genitive "ছবিটাটার") is left alone by the lookahead.
 */

// Specified shape (do not "improve" silently — cross-unit §6 checklist
// pins this regex): one Bengali char, then a classifier, then the SAME
// classifier again, not followed by another Bengali char.
const DOUBLED_SUFFIX_RE = /([\u0980-\u09FF])(টা|টি|গুলো|গুলা|খানা|খানি|জন)\2(?![\u0980-\u09FF])/gu;

// Same Bengali normalisation as normalizeBn (lib/mayaCore.js) —
// NFC + the two-codepoint য়/ড়/ঢ় forms folded to single codepoints.
// Inlined here on purpose: this module must stay dependency-free.
function normalizeBnText(text = '') {
    return String(text || '')
        .normalize('NFC')
        .replace(/\u09AF\u09BC/g, 'য়')
        .replace(/\u09A1\u09BC/g, 'ড়')
        .replace(/\u09A2\u09BC/g, 'ঢ়');
}

// Code-span protection, same PUA placeholders as textSanitizer
// (protectCodeBlocks): fenced blocks + inline `spans` are never touched.
function maskCodeSpans(text) {
    const blocks = [];
    let masked = String(text || '').replace(/```[\s\S]*?```/g, (match) => {
        blocks.push(match);
        return `\uE010C${blocks.length - 1}\uE011`;
    });
    masked = masked.replace(/`[^`\n]+`/g, (match) => {
        blocks.push(match);
        return `\uE010C${blocks.length - 1}\uE011`;
    });
    return { masked, blocks };
}

function restoreCodeSpans(text, blocks) {
    if (!blocks || !blocks.length) return text;
    return String(text || '').replace(/\uE010C(\d+)\uE011/g, (_, idx) => blocks[Number(idx)] ?? '');
}

function dedupOnce(text) {
    DOUBLED_SUFFIX_RE.lastIndex = 0;
    return String(text || '').replace(DOUBLED_SUFFIX_RE, '$1$2');
}

// Collapse immediate reduplication of an attached Bengali classifier.
// ছবিটাটা→ছবিটা, দুটোটাটা→দুটোটা, বইগুলোগুলো→বইগুলো.
// Leaves alone: টাটা (goodbye), দুটো, একটা, ছবিটা, টাটা কোম্পানি.
// Idempotent: repeated application reaches the same fixed point, so a
// triple ("ছবিটাটাটা") collapses fully across the bounded loop.
function dedupBengaliSuffixes(text = '') {
    const normalized = normalizeBnText(text);
    if (!normalized) return '';
    const { masked, blocks } = maskCodeSpans(normalized);
    let out = masked;
    for (let i = 0; i < 8; i++) {
        const next = dedupOnce(out);
        if (next === out) break;
        out = next;
    }
    return restoreCodeSpans(out, blocks);
}

// True when the (code-span-masked, NFC-normalised) text contains a
// doubled classifier anywhere outside code spans.
function hasDoubledSuffix(text = '') {
    const normalized = normalizeBnText(text);
    if (!normalized) return false;
    const masked = normalized
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`[^`\n]+`/g, ' ');
    DOUBLED_SUFFIX_RE.lastIndex = 0;
    return DOUBLED_SUFFIX_RE.test(masked);
}

module.exports = { dedupBengaliSuffixes, hasDoubledSuffix, normalizeBnText };
