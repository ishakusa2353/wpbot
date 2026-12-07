'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — Personality rewrite pass।
 *
 * ধারণার উৎস: botpress `plugins/personality/` — beforeOutgoingMessage
 * হুকে প্রতিটি টেক্সট রিপ্লাই LLM দিয়ে পার্সোনায় rewrite করা।
 * TS কোড কিছুই নেওয়া হয়নি — Maya-র সংস্করণ নতুন করে CJS-এ লেখা।
 *
 * চুক্তি (খরচের কারণে সতর্ক):
 *  - DEFAULT OFF — rewrite শুধু তখনই চলে যখন settings.maya.persona
 *    .rewriteEnabled === true অথবা env PERSONA_REWRITE_ENABLED === 'true'।
 *    settings-এ চাবি যোগ করা wiring-এর কাজ (M6-WIRING.md)।
 *  - LLM কলটি inject করা হয় (generate: async (prompt) => string) —
 *    এই মডিউল নিজে aiOrchestrator require করে না (সাইকেল এড়াতে)।
 *  - যেকোনো ব্যর্থতায় মূল টেক্সটই ফেরে (fail-open to original):
 *    generate throw করলে, খালি/অতিরিক্ত লম্বা ফল এলে, বা rewrite-এ
 *    "আমি AI/বট" জাতীয় আত্ম-পরিচয় থাকলে — rewrite বাতিল।
 *  - তথ্য/সংখ্যা/নাম বদলানো নিষেধ — প্রম্পটে স্পষ্ট নির্দেশ আছে।
 */

const AI_SELF_CLAIM_RE = /আমি\s+(একটি\s+)?(AI|এআই|বট|রোবট|চ্যাটবট|কৃত্রিম\s*বুদ্ধিমত্তা)/i;
const MAX_REWRITE_CHARS = 4000;

const DEFAULT_PERSONA = Object.freeze({
    name: 'Ishak Ai',
    style: 'warm-brief',
    guidance: 'ভদ্র, সংক্ষিপ্ত, স্বাভাবিক বাংলায় কথা বলো — যেন প্রাইম মনিরের বিশ্বস্ত পার্সোনাল অ্যাসিস্ট্যান্ট কথা বলছে।'
});

function isRewriteEnabled(settings, env) {
    const e = env || process.env;
    if (e && e.PERSONA_REWRITE_ENABLED === 'true') return true;
    try {
        return !!(settings && settings.maya && settings.maya.persona && settings.maya.persona.rewriteEnabled === true);
    } catch {
        return false;
    }
}

function buildRewritePrompt(text, persona) {
    const p = persona || DEFAULT_PERSONA;
    const guidance = (p && p.guidance) || DEFAULT_PERSONA.guidance;
    return [
        'তুমি Ishak Ai — প্রাইম মনিরের পার্সোনাল অ্যাসিস্ট্যান্ট। নিচের রিপ্লাইটি তোমার ভঙ্গিতে আবার লেখো।',
        'নির্দেশনা: ' + guidance,
        'কঠোর নিয়ম:',
        '১. তথ্য, সংখ্যা, নাম, তারিখ, লিংক — হুবহু একই রাখবে; কিছু যোগ করবে না, কিছু বাদ দেবে না।',
        '২. নিজেকে কখনো AI, বট, রোবট বা চ্যাটবট বলবে না।',
        '৩. অর্থ বদলাবে না; শুধু ভঙ্গি/সুর ঠিক করবে। সংক্ষিপ্ত রাখবে।',
        '৪. শুধু নতুন রিপ্লাইটিই দেবে — ব্যাখ্যা বা উদ্ধৃতি চিহ্ন যোগ করবে না।',
        '',
        'মূল রিপ্লাই:',
        String(text == null ? '' : text)
    ].join('\n');
}

async function rewriteReply(text, opts) {
    const original = String(text == null ? '' : text);
    const o = opts || {};
    if (!o.enabled) return { text: original, rewritten: false, reason: 'disabled' };
    if (typeof o.generate !== 'function') return { text: original, rewritten: false, reason: 'no-generate-fn' };
    if (!original.trim()) return { text: original, rewritten: false, reason: 'empty' };
    let out = '';
    try {
        out = await o.generate(buildRewritePrompt(original, o.persona));
    } catch {
        return { text: original, rewritten: false, reason: 'generate-failed' };
    }
    const clean = String(out == null ? '' : out).trim();
    if (!clean) return { text: original, rewritten: false, reason: 'empty-result' };
    if (clean.length > MAX_REWRITE_CHARS) return { text: original, rewritten: false, reason: 'too-long' };
    if (AI_SELF_CLAIM_RE.test(clean)) return { text: original, rewritten: false, reason: 'self-claim-blocked' };
    return { text: clean, rewritten: true, reason: 'ok' };
}

module.exports = {
    AI_SELF_CLAIM_RE,
    MAX_REWRITE_CHARS,
    DEFAULT_PERSONA,
    isRewriteEnabled,
    buildRewritePrompt,
    rewriteReply
};
