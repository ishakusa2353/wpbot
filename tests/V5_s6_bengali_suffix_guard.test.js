'use strict';
// Maya v5.0 §6 — Bengali hygiene: double-suffix guard (lib/bengaliSuffixGuard).
// plain node:test + node:assert/strict. Run: node tests/V5_s6_bengali_suffix_guard.test.js
// (also picked up by tests/run-all.js / npm test).
//
// Covers ONLY §6: guard unit tests (positive/negative, code-span skip,
// idempotence, NFC), prompt tests (rule line in buildMayaPrompt +
// buildGuardedSystemPrompt output, S16-style vm extraction), provider-level
// stripReasoningArtifacts dedup, and end-to-end via sanitizeHumanReply.
// No real AI calls, no WhatsApp sends. Cross-unit §6 checklist tests for
// other units' features live in those units' files, not here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { dedupBengaliSuffixes, hasDoubledSuffix } = require(path.join(APP_ROOT, 'lib/bengaliSuffixGuard'));
const mayaCore = require(path.join(APP_ROOT, 'lib/mayaCore'));

// য়-এর দুই এনকোডিং (U+09DF একক কোডপয়েন্ট / য U+09AF + ় U+09BC) এক করে
// নেওয়া — যাতে টেস্টের literal আর সোর্সের literal-এর এনকোডিং-পার্থক্যে ভুল
// FAIL না হয় (tests/S15_persona_p3.test.js-এর মতোই)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');

// Canonical prompt line — MUST be byte-identical in both prompt builders
// (commands/chatbot.js buildMayaPrompt style block + lib/aiOrchestrator.js
// buildGuardedSystemPrompt rules), so the model never gets two wordings.
const RULE_LINE = '[BANGLA_SUFFIX] বাংলায় কোনো শব্দের শেষে নির্দেশক (টা/টি/গুলো/খানা) কখনো দুবার লিখবে না — "ছবিটা", "দুটো", "বইগুলো" ঠিক; "ছবিটাটা", "দুটোটাটা" ভুল।';

// ---- guard unit: positive shapes ---------------------------------------
test('T1: specified doubles collapse (ছবিটাটা→ছবিটা, দুটোটাটা→দুটোটা, বইগুলোগুলো→বইগুলো)', () => {
    assert.equal(dedupBengaliSuffixes('ছবিটাটা'), 'ছবিটা');
    assert.equal(dedupBengaliSuffixes('দুটোটাটা'), 'দুটোটা');
    assert.equal(dedupBengaliSuffixes('বইগুলোগুলো'), 'বইগুলো');
});

test('T2: other classifiers collapse (গুলা/খানা/খানি/জন/টি)', () => {
    assert.equal(dedupBengaliSuffixes('বইগুলাগুলা'), 'বইগুলা');
    assert.equal(dedupBengaliSuffixes('কাপখানাখানা'), 'কাপখানা');
    assert.equal(dedupBengaliSuffixes('বইটিটি'), 'বইটি');
    assert.equal(dedupBengaliSuffixes('দুজনজন'), 'দুজন');
    assert.equal(dedupBengaliSuffixes('চামচখানিখানি'), 'চামচখানি');
});

test('T3: doubling inside a sentence collapses, rest of the sentence intact', () => {
    assert.equal(
        dedupBengaliSuffixes('এই ছবিটাটা দেখো, দুটোটাটা নাও।'),
        'এই ছবিটা দেখো, দুটোটা নাও।'
    );
    assert.equal(dedupBengaliSuffixes('ছবিটাটা।'), 'ছবিটা।');
});

// ---- guard unit: negative cases (must NOT change) ----------------------
test('T4: negatives unchanged — টাটা (goodbye), দুটো, একটা, ছবিটা, টাটা কোম্পানি', () => {
    for (const s of ['টাটা', 'দুটো', 'একটা', 'ছবিটা', 'বইগুলো', 'টাটা কোম্পানি', 'আমি ভালো আছি।', 'টাটা, ভালো থেকো।']) {
        assert.equal(dedupBengaliSuffixes(s), s, `"${s}" বদলানো চলবে না`);
        assert.equal(hasDoubledSuffix(s), false, `"${s}"-এ doubled suffix থাকা চলবে না`);
    }
});

test('T5: hasDoubledSuffix detects doubles, ignores singles', () => {
    assert.equal(hasDoubledSuffix('ছবিটাটা'), true);
    assert.equal(hasDoubledSuffix('দুটোটাটা আর বইগুলোগুলো'), true);
    assert.equal(hasDoubledSuffix('ছবিটা আর দুটো বইগুলো'), false);
    assert.equal(hasDoubledSuffix(''), false);
    assert.equal(hasDoubledSuffix('hello world'), false);
});

// ---- guard unit: code spans + idempotence + NFC -------------------------
test('T6: backtick code spans are protected (fenced + inline)', () => {
    assert.equal(dedupBengaliSuffixes('`ছবিটাটা` দেখো'), '`ছবিটাটা` দেখো');
    assert.equal(dedupBengaliSuffixes('```\nছবিটাটা\n```'), '```\nছবিটাটা\n```');
    assert.equal(
        dedupBengaliSuffixes('এই `x ছবিটাটা` আর ছবিটাটা দেখো'),
        'এই `x ছবিটাটা` আর ছবিটা দেখো'
    );
    assert.equal(hasDoubledSuffix('`ছবিটাটা`'), false);
});

test('T7: idempotent — dedup(dedup(x)) === dedup(x), triple collapses fully', () => {
    for (const s of ['ছবিটাটা', 'ছবিটাটাটা', 'এই ছবিটাটা দেখো, দুটোটাটা নাও।', 'টাটা']) {
        const once = dedupBengaliSuffixes(s);
        assert.equal(dedupBengaliSuffixes(once), once, `"${s}" idempotent হতে হবে`);
    }
    assert.equal(dedupBengaliSuffixes('ছবিটাটাটা'), 'ছবিটা');
});

test('T8: NFC-normalises first (য + ় → য়, like normalizeBn)', () => {
    assert.equal(dedupBengaliSuffixes('য\u09BC'), 'য়');
    assert.equal(dedupBengaliSuffixes('মায়াটাটা'), 'মায়াটা');
});

// ---- prompt: static presence in both builders ---------------------------
const CHATBOT_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands/chatbot.js'), 'utf8');
const ORCH_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib/aiOrchestrator.js'), 'utf8');

test('T9: canonical [BANGLA_SUFFIX] line present in BOTH prompt builders, word-for-word', () => {
    assert.ok(norm(CHATBOT_SRC).includes(norm(RULE_LINE)), 'buildMayaPrompt style block-এ rule line থাকতে হবে');
    assert.ok(norm(ORCH_SRC).includes(norm(RULE_LINE)), 'buildGuardedSystemPrompt rules-এ rule line থাকতে হবে');
});

test('T10: guard is wired in at all three points (source-level)', () => {
    assert.ok(
        ORCH_SRC.includes("bengaliSuffixGuard?.dedupBengaliSuffixes"),
        'stripReasoningArtifacts-এ dedup কল থাকতে হবে'
    );
    const coreSrc = fs.readFileSync(path.join(APP_ROOT, 'lib/mayaCore.js'), 'utf8');
    assert.ok(
        coreSrc.includes("bengaliSuffixGuard?.dedupBengaliSuffixes"),
        'sanitizeHumanReply-এ dedup কল থাকতে হবে'
    );
    assert.ok(
        CHATBOT_SRC.includes("bengaliSuffixGuard?.dedupBengaliSuffixes"),
        'runChatProcessing-এর ফাইনাল ধাপে dedup কল থাকতে হবে'
    );
});

// ---- prompt: runtime output (S15/S16-style vm extraction) ---------------
// Brace-counting scanner from tests/S15_persona_p3.test.js — skips strings,
// template literals (incl. ${...} nesting), regex literals and comments.
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} not found`);
    const paren = src.indexOf('(', start);
    let pdepth = 0;
    let j = paren;
    let pmode = 'code';
    while (j < src.length) {
        const c = src[j];
        const n = src[j + 1] || '';
        if (pmode === 'sq') { if (c === '\\') { j += 2; continue; } if (c === "'") pmode = 'code'; j++; continue; }
        if (pmode === 'dq') { if (c === '\\') { j += 2; continue; } if (c === '"') pmode = 'code'; j++; continue; }
        if (pmode === 'tpl') {
            if (c === '\\') { j += 2; continue; }
            if (c === '`') pmode = 'code';
            j++; continue;
        }
        if (c === "'") { pmode = 'sq'; j++; continue; }
        if (c === '"') { pmode = 'dq'; j++; continue; }
        if (c === '`') { pmode = 'tpl'; j++; continue; }
        if (c === '(') pdepth++;
        if (c === ')') { pdepth--; if (pdepth === 0) break; }
        j++;
    }
    assert.ok(pdepth === 0, `${name}: unbalanced params`);
    const open = src.indexOf('{', j);
    assert.ok(open !== -1, `${name}: no opening brace`);
    let depth = 0;
    let i = open;
    let mode = 'code'; // code | sq | dq | tpl | line | block | regex | rclass
    const tplStack = [];
    let prevSig = '';
    while (i < src.length) {
        const c = src[i];
        const n = src[i + 1] || '';
        if (mode === 'line') {
            if (c === '\n') mode = 'code';
            i++;
            continue;
        }
        if (mode === 'block') {
            if (c === '*' && n === '/') { mode = 'code'; i += 2; continue; }
            i++;
            continue;
        }
        if (mode === 'sq') {
            if (c === '\\') { i += 2; continue; }
            if (c === "'") mode = 'code';
            i++;
            continue;
        }
        if (mode === 'dq') {
            if (c === '\\') { i += 2; continue; }
            if (c === '"') mode = 'code';
            i++;
            continue;
        }
        if (mode === 'tpl') {
            if (c === '\\') { i += 2; continue; }
            if (c === '`') { mode = 'code'; i++; continue; }
            if (c === '$' && n === '{') { tplStack.push(depth); mode = 'code'; i += 2; continue; }
            i++;
            continue;
        }
        if (mode === 'regex') {
            if (c === '\\') { i += 2; continue; }
            if (c === '[') { mode = 'rclass'; i++; continue; }
            if (c === '/') { mode = 'code'; i++; continue; }
            i++;
            continue;
        }
        if (mode === 'rclass') {
            if (c === '\\') { i += 2; continue; }
            if (c === ']') mode = 'regex';
            i++;
            continue;
        }
        // mode === 'code'
        if (c === "'") { mode = 'sq'; i++; continue; }
        if (c === '"') { mode = 'dq'; i++; continue; }
        if (c === '`') { mode = 'tpl'; i++; continue; }
        if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
        if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
        if (c === '/' && (/[(,=:[!&|?{};]/.test(prevSig) || prevSig === '')) {
            mode = 'regex'; i++; continue;
        }
        if (c === '{') { depth++; prevSig = c; i++; continue; }
        if (c === '}') {
            if (tplStack.length && depth === tplStack[tplStack.length - 1]) {
                tplStack.pop();
                mode = 'tpl';
                i++;
                continue;
            }
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
            prevSig = c;
            i++;
            continue;
        }
        if (!/\s/.test(c)) prevSig = c;
        i++;
    }
    throw new Error(`${name}: unbalanced braces — extraction failed`);
}

function loadRealFunction(src, name, stubs) {
    const fnSrc = extractFunction(src, name);
    const sandbox = { ...stubs };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.__fn = ${name};`, sandbox);
    assert.equal(typeof sandbox.__fn, 'function', `${name} did not load`);
    return sandbox.__fn;
}

const BRANDING = () => ({ assistantName: 'মায়া', ownerName: 'প্রাইম মনির' });

const buildGuardedSystemPrompt = loadRealFunction(ORCH_SRC, 'buildGuardedSystemPrompt', {
    settings: {
        maya: {
            persona: { identityLock: true, allowFakeCallPromises: false, liveDhakaTimeContext: true },
            emoji: {}
        }
    },
    getLiveBranding: BRANDING,
    getDhakaLiveTimeContext: () => 'বর্তমান বাংলাদেশ সময় (Asia/Dhaka): শুক্রবার, ২৯ নভেম্বর ২০২৬, রাত ১২:৪১।'
});

const stripReasoningArtifacts = loadRealFunction(ORCH_SRC, 'stripReasoningArtifacts', {
    settings: { maya: { emoji: { disableTrailingSignatureEmoji: false } } },
    getLiveBranding: BRANDING,
    TRAIN_TOPIC_RE: /$^/,
    GLITCH_TRAIN_RE: /$^/,
    // Real guard — otherwise the vm sandbox has no bengaliSuffixGuard and
    // the provider-level dedup is silently skipped (try/catch fallback).
    bengaliSuffixGuard: require(path.join(APP_ROOT, 'lib/bengaliSuffixGuard'))
});

test('T11: buildGuardedSystemPrompt output carries the [BANGLA_SUFFIX] line', () => {
    const prompt = buildGuardedSystemPrompt('');
    const line = norm(prompt).split('\n').find((l) => l.includes('[BANGLA_SUFFIX]'));
    assert.ok(line, `guarded prompt-এ [BANGLA_SUFFIX] line থাকতে হবে: ${prompt}`);
    assert.equal(norm(line), norm(RULE_LINE));
    // Already-guarded base must not duplicate the rule.
    const twice = buildGuardedSystemPrompt(RULE_LINE);
    assert.equal(
        norm(twice).split('\n').filter((l) => l.includes('[BANGLA_SUFFIX]')).length,
        1,
        'rule line ডাবল হওয়া চলবে না'
    );
});

// S16 harness for buildMayaPrompt (tests/S16_persona_prompt.test.js) —
// fake sub-session owner name, never the root default.
function makeBuildMayaPrompt(ownerName) {
    return loadRealFunction(CHATBOT_SRC, 'buildMayaPrompt', {
        getIdentity: () => ({
            assistantName: 'মায়া',
            ownerName,
            botName: 'PRIME MONIR',
            ownerWebsite: 'https://prime-web.netlify.app'
        }),
        getDhakaTimeInfo: () => ({ formatted: 'শুক্রবার, ২৯ নভেম্বর ২০২৬, রাত ১২:৪১' }),
        getOwnerStatus: () => ({ active: false, note: '', mode: '' }),
        getOwnerPrefs: () => ({}),
        getOwnerRules: () => [],
        identityGuardMod: {
            sanitizeNonOwnerName: (n) => n || '',
            buildStrictIdentityDirective: () => '',
            shouldBlockMemoryWrite: () => false
        },
        voiceEngineMod: null,
        buildLanguageDirective: () => ''
    });
}

test('T12: buildMayaPrompt output carries the [BANGLA_SUFFIX] line (S16-style)', () => {
    const buildMayaPrompt = makeBuildMayaPrompt('টেস্ট বস');
    const prompt = buildMayaPrompt({
        isVerifiedOwner: true,
        memoryScopeKey: 'test',
        role: 'auto',
        style: 'apni',
        scriptInfo: { mode: 'bn' },
        pushName: 'টেস্ট ইউজার',
        profile: { facts: [] },
        customRule: '',
        learnedContext: '',
        vectorContext: '',
        researchContext: '',
        businessDirective: '',
        knowledgeBlock: '',
        intentResult: null,
        mediaKind: '',
        audioMood: '',
        forceVoice: false,
        isVoiceInput: false,
        willSendVoice: false,
        isTakeover: false,
        sessionOwnerName: 'টেস্ট বস'
    });
    const line = norm(prompt).split('\n').find((l) => l.includes('[BANGLA_SUFFIX]'));
    assert.ok(line, `buildMayaPrompt output-এ [BANGLA_SUFFIX] line থাকতে হবে`);
    // Style block-এর bullet (• ) ছাড়া বাকিটা canonical line-এর হুবহু।
    assert.equal(norm(line).replace(/^•\s*/, ''), norm(RULE_LINE));
});

// ---- provider level + end-to-end -----------------------------------------
test('T13: stripReasoningArtifacts dedups at provider level (emergency-backup path)', () => {
    assert.equal(
        norm(stripReasoningArtifacts('এই ছবিটাটা দেখো')),
        norm('এই ছবিটা দেখো')
    );
    assert.equal(norm(stripReasoningArtifacts('টাটা, ভালো থেকো।')), norm('টাটা, ভালো থেকো।'));
});

test('T14: end-to-end — sanitizeHumanReply collapses doubles, keeps টাটা', () => {
    const out = mayaCore.sanitizeHumanReply('এই ছবিটাটা দেখো, দুটোটাটা নাও।', false, 'tumi', 'general', {});
    assert.ok(norm(out).includes(norm('ছবিটা')), `আউটপুটে "ছবিটা" থাকতে হবে, পেলাম: ${out}`);
    assert.ok(norm(out).includes(norm('দুটোটা')), `আউটপুটে "দুটোটা" থাকতে হবে, পেলাম: ${out}`);
    assert.ok(!norm(out).includes(norm('ছবিটাটা')), `আউটপুটে "ছবিটাটা" থাকা চলবে না, পেলাম: ${out}`);
    assert.ok(!norm(out).includes(norm('দুটোটাটা')), `আউটপুটে "দুটোটাটা" থাকা চলবে না, পেলাম: ${out}`);
    const bye = mayaCore.sanitizeHumanReply('টাটা, ভালো থেকো।', false, 'tumi', 'general', {});
    assert.ok(norm(bye).includes(norm('টাটা')), `goodbye "টাটা" অক্ষত থাকতে হবে, পেলাম: ${bye}`);
});
