'use strict';
// v8.0 U8 (§5) — Banglish rule + max_tokens 420→800 (D6: 800 first, NOT 1024).
//
// D6 discipline: wake text branch 420→800, rewrite budgets 480/420→800.
// Voice stays 260 (voice replies are 2–3 short sentences, TTS-gated at
// 360 chars; 260 tokens ≈ 1000+ chars, already ~3× the cap).
//
// AUDIT CORRECTION (planning run, re-verified live at 5b09a8b3): the audit
// names only the enforceReplyLanguage FALLBACK site (mayaCore :502), but
// the live rewrite path is aiOrchestrator.fastRewrite — enforceReplyLanguage
// (mayaCore :496-497) prefers fastRewrite whenever it exists, and it always
// exists (mayaCore :63 requires ./aiOrchestrator at boot). Raising only the
// fallback would leave R5 live (rewrites still truncate at 480). Both
// sites are raised here.
//
// Flow proof (preserved, not re-tested with network): wake 800 ->
// generateWithFailover spreads options into the provider call
// (mayaCore :3363) -> callGeminiProvider maxOutputTokens (:3076) /
// callOpenAICompatProvider max_tokens (:3169), overriding their 520
// defaults. Rewrite 800 -> fastRewrite -> generateReply (honours
// maxTokens, aiOrchestrator :1180/:1184) -> same provider calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const mayaCoreSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaCore.js'), 'utf8');
const orchestratorSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'aiOrchestrator.js'), 'utf8');

const langGuard = require('../lib/langGuard');
const { aiOrchestrator } = require('../lib/aiOrchestrator');

// The wake generateWithFailover call (unique marker: destructured aiText).
function wakeCallSlice() {
    const start = mainSrc.indexOf('const { text: aiText, provider } = await mayaCore.generateWithFailover');
    assert.ok(start >= 0, 'wake generateWithFailover call must exist');
    const end = mainSrc.indexOf('});', start);
    assert.ok(end > start, 'wake call must close');
    return mainSrc.slice(start, end + 3);
}

// The wake systemPrompt array (unique marker: assistant-name line).
function wakePromptSlice() {
    const start = mainSrc.indexOf('const systemPrompt = [');
    assert.ok(start >= 0, 'wake systemPrompt array must exist');
    const end = mainSrc.indexOf('].filter(Boolean)', start);
    assert.ok(end > start, 'wake systemPrompt array must close');
    return mainSrc.slice(start, end);
}

// A function-body slice from its definition to the next col-0 closing brace.
function fnSlice(src, marker) {
    const start = src.indexOf(marker);
    assert.ok(start >= 0, `${marker} must exist`);
    const end = src.indexOf('\n}\n', start);
    assert.ok(end > start, `${marker} must close`);
    return src.slice(start, end);
}

test('U8/1 wake: text branch maxTokens 420→800, no 420 left in the call', () => {
    const slice = wakeCallSlice();
    assert.ok(slice.includes('maxTokens: wantVoice ? 260 : 800'), slice);
    assert.ok(!slice.includes('420'), `stale 420 in wake call: ${slice}`);
});

test('U8/2 rewrite budgets are 800 (fastRewrite AND enforceReplyLanguage fallback)', () => {
    const fast = fnSlice(orchestratorSrc, 'async fastRewrite(');
    assert.ok(fast.includes('maxTokens: 800'), fast);
    assert.ok(!fast.includes('maxTokens: 480'), `stale 480 in fastRewrite: ${fast}`);
    const enforce = fnSlice(mayaCoreSrc, 'async function enforceReplyLanguage(');
    assert.ok(enforce.includes('maxTokens: 800'), enforce);
    assert.ok(!enforce.includes('maxTokens: 420'), `stale 420 in enforceReplyLanguage: ${enforce}`);
    assert.ok(enforce.includes('budgetMs: 7000'), 'fallback budgetMs 7000 unchanged');
});

test('U8/3 wake prompt carries the Banglish rule with the three observed errors', () => {
    const slice = wakePromptSlice();
    assert.ok(slice.includes('Banglish rule'), slice);
    assert.ok(slice.includes('Hailo'), 'rule must name the Hailo error');
    assert.ok(slice.includes('theko'), 'rule must name the theko error');
    assert.ok(slice.includes('Naki'), 'rule must name the sentence-initial Naki error');
    assert.ok(slice.includes("targetLangMode === 'banglish_reply'"), 'rule must be conditional on banglish_reply');
});

test('U8/4 guard: provider defaults untouched (no scope creep)', () => {
    assert.ok(mayaCoreSrc.includes('maxTokens = 520, ignoreModelCooldown = false, timeoutMs = 12000'),
        'callGeminiProvider default must stay 520');
    assert.ok(mayaCoreSrc.includes('maxTokens = 520, ignoreModelCooldown = false, timeoutMs = 9000'),
        'callOpenAICompatProvider default must stay 520');
    assert.ok(orchestratorSrc.includes('maxTokens = 768,'),
        'generateReply default must stay 768');
});

test('U8/5 long Banglish reply survives the rewrite path whole (past the old 420 boundary)', async () => {
    // ~600+ tokens of Bangla script (violates banglish_reply, so the
    // rewrite path actually runs) and ~700+ tokens of Banglish out.
    const banglaSentence = 'আমি আজ সকালে ঘুম থেকে উঠে বন্ধুদের সাথে ক্রিকেট খেলতে গিয়েছিলাম এবং সেখানে অনেক মজা করেছি। ';
    const banglishSentence = 'Ami aaj shokale ghum theke uthe bondhuder sathe cricket khelte giyechilam ebong shekhane onek moja korechi. ';
    const longBangla = banglaSentence.repeat(30);
    const longBanglish = banglishSentence.repeat(30);
    assert.ok(longBangla.length > 2400, `fixture must be long: ${longBangla.length}`);
    assert.ok(longBanglish.length > 3000, `fixture must be long: ${longBanglish.length}`);
    assert.ok(langGuard.hasLanguageViolation('banglish_reply', longBangla),
        'fixture must actually trigger the rewrite path');

    // Echo stub = the rewrite provider returning the whole long reply.
    // (enforceOutputLanguage trims the rewrite, so compare against the
    // trimmed fixture — the trim is intended, not a cut.)
    const res = await langGuard.enforceOutputLanguage(longBangla, 'banglish_reply', 'tumi',
        async () => longBanglish);
    assert.equal(res.method, 'ai_rewrite');
    assert.equal(res.text, longBanglish.trim(), 'rewrite must come back whole, not cut at the old boundary');
    assert.equal(res.text.length, longBanglish.trim().length);

    // Timeout-fallback: fastRewrite returns '' when generateReply fails
    // (timeout path — fastRewriteTimeoutMs 6500, unchanged by this unit).
    // Stubbed at the instance level (no network, no real provider).
    const origGenerateReply = aiOrchestrator.generateReply.bind(aiOrchestrator);
    aiOrchestrator.generateReply = async () => ({ ok: false, text: '', provider: 'none', model: 'none', error: 'timeout' });
    try {
        assert.equal(await aiOrchestrator.fastRewrite('timeout probe'), '',
            'on timeout fastRewrite must return empty string');
    } finally {
        aiOrchestrator.generateReply = origGenerateReply;
    }

    // And the empty rewrite does NOT drop the reply: the offline
    // transliterator delivers it whole instead (graceful delivery).
    // NOTE (code truth, not the brief's shorthand): the fallback is the
    // transliterator, not the original Bangla text — meaning is preserved
    // and nothing is dropped or truncated.
    const fallback = await langGuard.enforceOutputLanguage(longBangla, 'banglish_reply', 'tumi',
        async () => '');
    assert.equal(fallback.method, 'offline_transliterator');
    assert.ok(fallback.text && fallback.text.length > 0, 'fallback must deliver a reply');
    assert.ok(fallback.text.includes('Ami aj sokale'), 'fallback must carry the transliterated content');
    assert.ok(fallback.text.length >= longBangla.length * 0.9,
        `fallback must deliver the whole reply, not a cut: ${fallback.text.length} vs ${longBangla.length}`);
    // KNOWN pre-existing gap (NOT fixed in this unit, langGuard untouched):
    // the transliterator leaves the nukta U+09BC unmapped ("gijo়echilam"),
    // so a strict zero-Bangla-chars assertion would fail. Out of scope.
});

test('U8/6 voice branch preserved: wake call still reads wantVoice ? 260 : 800', () => {
    const slice = wakeCallSlice();
    assert.match(slice, /maxTokens:\s*wantVoice \? 260 : 800/);
});
