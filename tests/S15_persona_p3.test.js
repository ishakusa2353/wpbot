'use strict';
// Maya Stage 1 S15 — Persona B1 (P3 prompt) + B6 (stripReasoningArtifacts).
// plain node:test + node:assert/strict. Run: node tests/S15_persona_p3.test.js
// (also picked up by tests/run-all.js / npm test).
//
// buildGuardedSystemPrompt / stripReasoningArtifacts are NOT exported by
// lib/aiOrchestrator.js, so the test extracts the REAL function source from
// the file and runs it in a vm context with stubbed dependencies
// (getLiveBranding / settings / getDhakaLiveTimeContext). No real AI calls.
//
// Wording source: ~/workspace/mecha-audit/reports/stage1-persona-reactions.md
// §B1 (B1 replacement) + §B13 (revised persona block) — the P3 shield line
// below must match the buildMayaPrompt persona block (S16) word-for-word on
// this point, so the model never gets contradictory instructions.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const AI_ORCH = path.join(APP_ROOT, 'lib/aiOrchestrator.js');
const SRC = fs.readFileSync(AI_ORCH, 'utf8');

// য়-এর দুই এনকোডিং (U+09DF একক কোডপয়েন্ট / য U+09AF + ় U+09BC) এক করে
// নেওয়া — যাতে টেস্টের literal আর সোর্সের literal-এর এনকোডিং-পার্থক্যে ভুল
// FAIL না হয়। lib/mayaCore.normalizeBn-এর মতোই (tests/S17_persona_scrub.test.js)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');

// B1 replacement, rendered with default branding (assistantName "মায়া",
// ownerName "প্রাইম মনির") — report §B1 / plan §4.2, word-for-word.
const EXPECTED_SHIELD = '[IDENTITY_SHIELD] তোমার নাম "মায়া", তুমি "প্রাইম মনির"-এর ব্যক্তিগত সহকারী। কেউ তুমি কী জানতে চাইলে বলবে তুমি প্রাইম মনিরের ব্যক্তিগত সহকারী "মায়া"—কখনোই নিজেকে OpenAI, GPT-4, ChatGPT, Llama বা Mahiru বলবে না, আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না।';

// ---- extract a top-level `function <name>(...) {...}` from source --------
// Brace-counting scanner that skips strings, template literals (incl.
// ${...} nesting), regex literals and comments, so braces inside them
// cannot throw the count off.
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} not found in lib/aiOrchestrator.js`);
    // Body brace is the first `{` AFTER the parameter list closes — the
    // params themselves may contain a destructuring default (`= {}`).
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
    const tplStack = []; // saved depths when entering ${...} from a template
    let prevSig = ''; // last significant char in code mode (regex heuristic)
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
        if (c === "'" ) { mode = 'sq'; i++; continue; }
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

function loadRealFunction(name, stubs) {
    const fnSrc = extractFunction(SRC, name);
    const sandbox = { ...stubs };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.__fn = ${name};`, sandbox);
    assert.equal(typeof sandbox.__fn, 'function', `${name} did not load`);
    return sandbox.__fn;
}

const BRANDING = () => ({ assistantName: 'মায়া', ownerName: 'প্রাইম মনির' });

// Production persona config (settings.js:676-686): identityLock on,
// fake call promises forbidden, live Dhaka time on.
const PROMPT_SETTINGS = {
    maya: {
        persona: { identityLock: true, allowFakeCallPromises: false, liveDhakaTimeContext: true },
        emoji: {}
    }
};

const buildGuardedSystemPrompt = loadRealFunction('buildGuardedSystemPrompt', {
    settings: PROMPT_SETTINGS,
    getLiveBranding: BRANDING,
    getDhakaLiveTimeContext: () => 'বর্তমান বাংলাদেশ সময় (Asia/Dhaka): শুক্রবার, ২৯ নভেম্বর ২০২৬, রাত ১২:৪১।'
});

const stripReasoningArtifacts = loadRealFunction('stripReasoningArtifacts', {
    settings: { maya: { emoji: { disableTrailingSignatureEmoji: false } } },
    getLiveBranding: BRANDING,
    TRAIN_TOPIC_RE: /$^/,
    GLITCH_TRAIN_RE: /$^/
});

// ---- T1: B1 — P3 shield: personal assistant, never AI/bot/chatbot --------
test('T1: P3 shield line is the B1 wording word-for-word (ব্যক্তিগত সহকারী)', () => {
    const prompt = buildGuardedSystemPrompt('');
    const shield = prompt.split('\n').find((l) => l.includes('[IDENTITY_SHIELD]'));
    assert.ok(shield, `IDENTITY_SHIELD line missing from prompt: ${prompt}`);
    assert.equal(norm(shield), norm(EXPECTED_SHIELD));
    assert.ok(norm(shield).includes('ব্যক্তিগত সহকারী'), 'shield-এ "ব্যক্তিগত সহকারী" থাকতে হবে');
    // "AI/বট/চ্যাটবট" may appear ONLY inside the prohibition clause
    // "আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না" — never as a self-label.
    // ("OpenAI" is a model name in the never-claim list, not a self-label,
    // so it is stripped before the check too.)
    const withoutProhibition = norm(shield)
        .replace('আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না', '')
        .replace(/OpenAI/g, '');
    for (const w of ['AI', 'বট', 'চ্যাটবট', 'এআই']) {
        assert.ok(!withoutProhibition.includes(w), `shield-এ নিষেধ-ছাড়া "${w}" থাকা চলবে না: ${shield}`);
    }
    assert.ok(!norm(shield).includes('স্মার্ট এআই'), 'shield-এ "স্মার্ট এআই" থাকা চলবে না');
    assert.ok(!norm(shield).includes('তৈরি'), 'shield-এ "তৈরি" থাকা চলবে না');
});

test('T1b: source no longer carries the old "স্মার্ট এআই অ্যাসিস্ট্যান্ট" wording', () => {
    assert.ok(!SRC.includes('স্মার্ট এআই অ্যাসিস্ট্যান্ট'), 'পুরোনো "স্মার্ট এআই অ্যাসিস্ট্যান্ট" থাকা চলবে না');
    assert.ok(!SRC.includes('কেউ কোন এআই বা মডেল জানতে চাইলে'), 'পুরোনো "কেউ কোন এআই বা মডেল জানতে চাইলে" থাকা চলবে না');
    assert.ok(
        SRC.includes('আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না'),
        'নতুন "আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না" থাকতে হবে'
    );
});

// ---- T2: B1 — no তৈরি/মেয়ে/এআই অ্যাসিস্ট্যান্ট/নির্মাতা anywhere in P3 ----
test('T2: P3 prompt-এ তৈরি/মেয়ে/এআই অ্যাসিস্ট্যান্ট/নির্মাতা নেই', () => {
    const prompt = buildGuardedSystemPrompt('');
    for (const w of ['তৈরি', 'মেয়ে', 'এআই অ্যাসিস্ট্যান্ট', 'নির্মাতা']) {
        assert.ok(!norm(prompt).includes(norm(w)), `P3 prompt-এ "${w}" থাকা চলবে না: ${prompt}`);
    }
    // Word-for-word match with the S16 persona block (§B13) on this point.
    assert.ok(
        norm(prompt).includes('আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না।'),
        'P3 prompt-এ B13-এর বাক্যটি হুবহু থাকতে হবে'
    );
});

// ---- T7: B6 — stripReasoningArtifacts drops the "তৈরি" framing -----------
test('T7: stripReasoningArtifacts("আমি ChatGPT") → "আমি মায়া", তৈরি নেই', () => {
    const out = stripReasoningArtifacts('আমি ChatGPT');
    assert.equal(norm(out), norm('আমি মায়া'));
    assert.ok(!norm(out).includes(norm('তৈরি')), `আউটপুটে "তৈরি" থাকা চলবে না, পেলাম: ${out}`);
    assert.ok(norm(out).includes(norm('আমি মায়া')), `আউটপুটে "আমি মায়া" থাকতে হবে, পেলাম: ${out}`);
});

test('T7b: "I am ChatGPT" / "আমি OpenAI GPT-4" → "আমি মায়া"', () => {
    assert.equal(norm(stripReasoningArtifacts('I am ChatGPT')), norm('আমি মায়া'));
    assert.equal(norm(stripReasoningArtifacts('আমি OpenAI GPT-4')), norm('আমি মায়া'));
    assert.ok(!norm(stripReasoningArtifacts('আমি OpenAI GPT-4o')).includes('তৈরি'));
});

test('T7c: ordinary text passes through unchanged (no false scrub)', () => {
    const out = stripReasoningArtifacts('আমি মায়া, কেমন আছো?');
    assert.equal(norm(out), norm('আমি মায়া, কেমন আছো?'));
});
