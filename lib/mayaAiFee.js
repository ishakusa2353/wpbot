'use strict';
/**
 * Maya M3b — AI কমান্ডগুলোর shared engine (groq/vision/aicode/chat)।
 *
 * Maya-র নিজের AI স্ট্যাক (lib/aiOrchestrator — Gemini/Groq/OpenRouter/
 * backup ফলব্যাকসহ) ব্যবহার করা হয়; FEE-র মতো প্রতিটি কমান্ডে আলাদা
 * Groq-fetch লেখা হয় না। FEE-র "gemini" আসলে Groq-ই ছিল (llama +
 * "You are Gemini" সিস্টেম-প্রম্পট) — এখানে আসল প্রোভাইডার-রাউটিং
 * ব্যবহৃত হয়। উত্তর mayaCore-র human-persona scrubber দিয়ে ছাঁকা
 * হয় (ai.js-প্যাটার্ন) — থাকলে প্রয়োগ, না-থাকলে সরাসরি।
 */

const orchestrator = (() => { try { return require('./aiOrchestrator'); } catch { return null; } })();
const scrubHumanIdentity = (() => {
    try { return require('./mayaCore').scrubHumanIdentity || ((t) => String(t || '')); } catch { return (t) => String(t || ''); }
})();

async function askAI(opts) {
    if (!orchestrator || typeof orchestrator.generateReply !== 'function') {
        return { ok: false, reason: 'engine' };
    }
    try {
        const res = await orchestrator.generateReply(opts);
        if (res && res.ok && res.text) {
            return { ok: true, text: scrubHumanIdentity(String(res.text).trim()), provider: res.provider, model: res.model };
        }
        return { ok: false, reason: 'empty' };
    } catch (err) {
        console.error('[mayaAiFee]', err?.message || err);
        return { ok: false, reason: 'error' };
    }
}

function aiFailText(reason, keyHint) {
    if (reason === 'engine') return '❌ AI ইঞ্জিন লোড হয়নি — একটু পর আবার চেষ্টা করো।';
    if (keyHint) return `❌ AI থেকে উত্তর পাওয়া যায়নি। ${keyHint} — বা একটু পর আবার চেষ্টা করো।`;
    return '❌ AI থেকে উত্তর পাওয়া যায়নি — একটু পর আবার চেষ্টা করো।';
}

module.exports = { askAI, aiFailText, scrubHumanIdentity };
