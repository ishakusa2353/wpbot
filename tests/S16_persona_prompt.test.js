'use strict';
// Maya Stage 1 S16 — Persona B2/B4/B5/B11 in commands/chatbot.js
// (buildMayaPrompt, plan §4.2 + §6 S16).
// plain node:test + node:assert/strict. Run: node tests/S16_persona_prompt.test.js
// (also picked up by tests/run-all.js / npm test).
//
// buildMayaPrompt is NOT exported by commands/chatbot.js, so the test
// extracts the REAL function source from the file and runs it in a vm
// context with stubbed dependencies (same pattern as tests/S15_persona_p3.test.js).
// No real AI calls, no WhatsApp sends.
//
// Wording source: ~/workspace/your_files/project-maya/stage1-merge-plan.md
// §4.2 (B2/B4/B5/B11 replacements) + §B13 revised persona block, and
// ~/workspace/mecha-audit/reports/stage1-persona-reactions.md §B2/B4/B5/B11.
//
// DYNAMIC ownerName (Prime extra 1, overrides the plan's literal wording):
// the plan prints the literal "প্রাইম মনির" in B4/B5, but the owner name
// must NEVER be hardcoded — buildMayaPrompt already interpolates
// ${id.ownerName} (via getIdentity() -> getLiveIdentity()), exactly like
// S15's buildGuardedSystemPrompt interpolates ${ownerName} (getLiveBranding).
// The new B4/B5 lines therefore keep the ${id.ownerName} interpolation and
// contain NO "প্রাইম মনির" literal. The tests render the prompt with FAKE
// sub-session owner names and assert the fake name is used (never the root
// default). NOTE: both S15 and this step resolve the name GLOBALLY
// (branding/settings), not per-session via tenantManager — true per-session
// resolution in the chat prompt is still open (see final report).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const CHATBOT = path.join(APP_ROOT, 'commands', 'chatbot.js');
const SRC = fs.readFileSync(CHATBOT, 'utf8');

// য়-এর দুই এনকোডিং (U+09DF একক কোডপয়েন্ট / য U+09AF + ় U+09BC) এক করে
// নেওয়া — যাতে টেস্টের literal আর সোর্সের literal-এর এনকোডিং-পার্থক্যে ভুল
// FAIL না হয় (tests/S15_persona_p3.test.js-এর মতোই)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');
const NSRC = norm(SRC);

// ---- extract a top-level `function <name>(...) {...}` from source --------
// (same brace-counting scanner as tests/S15_persona_p3.test.js — skips
// strings, template literals incl. ${...} nesting, regex literals and
// comments, so braces inside them cannot throw the count off).
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} not found in commands/chatbot.js`);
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
    let mode = 'code';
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

function loadRealFunction(name, stubs) {
    const fnSrc = extractFunction(SRC, name);
    const sandbox = { ...stubs };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.__fn = ${name};`, sandbox);
    assert.equal(typeof sandbox.__fn, 'function', `${name} did not load`);
    return sandbox.__fn;
}

// Fake sub-session owner names — must NEVER be the root default.
const FAKE_OWNER_A = 'টেস্ট বস';
const FAKE_OWNER_B = 'রহিম উদ্দিন';

function makeBuildMayaPrompt(ownerName) {
    return loadRealFunction('buildMayaPrompt', {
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

function renderPrompt(ownerName, facts = []) {
    const buildMayaPrompt = makeBuildMayaPrompt(ownerName);
    return buildMayaPrompt({
        isVerifiedOwner: true,
        memoryScopeKey: 'test',
        role: 'auto',
        style: 'apni',
        scriptInfo: { mode: 'bn' },
        pushName: 'টেস্ট ইউজার',
        profile: { facts },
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
        // BUGFIX-3: harness-এর fake নাম এখন verified session-owner নাম হিসেবে
        // পাঠানো হয় — না পাঠালে প্রম্পট জেনেরিক পরিচয় ব্যবহার করে (নাম নেই)।
        sessionOwnerName: ownerName
    });
}

const promptLines = (p) => norm(p).split('\n');
// The B4 first line: `তুমি "মায়া"—...` (identityLockBlock stub is empty).
// Literals are norm()ed too — the source spells য় decomposed (য+়) in places.
const firstLine = (p) => promptLines(p).find((l) => l.startsWith(norm('তুমি "মায়া"')));
// The B5 IDENTITY_SHIELD bullet (keeps the pre-existing "(মাহিরু)" note).
const shieldBullet = (p) => promptLines(p).find((l) => l.includes('কেউ তুমি কী জানতে চাইলে বলবে'));
// The B2 safety line 2.
const safetyLine2 = (p) => promptLines(p).find((l) => l.startsWith(norm('2. তোমার ভয়েস নোট')));

// ---- B2: "ঢাকায় থাকি" instruction gone, neutral deflection present ------
test('B2/static: old "ঢাকায় থাকি" instruction is gone from source', () => {
    assert.ok(!NSRC.includes(norm('ঢাকায় থাকি')), 'সোর্সে "ঢাকায় থাকি" থাকা চলবে না');
    assert.ok(!NSRC.includes(norm('বাসা জিজ্ঞেস করলে বলবে')), 'সোর্সে "বাসা জিজ্ঞেস করলে বলবে" থাকা চলবে না');
});

test('B2/render: home/location/age/family/Gmail question -> neutral "জানি না" deflection', () => {
    const prompt = renderPrompt(FAKE_OWNER_A);
    const line = safetyLine2(prompt);
    assert.ok(line, `safety line 2 missing from prompt: ${prompt.slice(0, 400)}`);
    assert.ok(
        norm(line).includes(norm('বাসা/ঠিকানা/লোকেশন/বয়স/পরিবার/Gmail জিজ্ঞেস করলে নিজের সম্পর্কে কোনো তথ্য বানাবে না')),
        `line 2-এ নতুন প্রশ্ন-তালিকা থাকতে হবে, পেলাম: ${line}`
    );
    assert.ok(
        norm(line).includes(norm('এটা আমি জানি না, বসকে জিজ্ঞেস করে জানাচ্ছি')),
        `line 2-এ deflection থাকতে হবে, পেলাম: ${line}`
    );
    assert.ok(!norm(line).includes(norm('ঢাকায় থাকি')), 'line 2-এ "ঢাকায় থাকি" থাকা চলবে না');
    // Voice capability instruction (first half of the line) unchanged.
    assert.ok(
        norm(line).includes(norm('ভয়েস নোট শোনা ও পাঠানোর পূর্ণ ক্ষমতা আছে')),
        'line 2-এর প্রথমার্ধ (ভয়েস ক্ষমতা) অপরিবর্তিত থাকতে হবে'
    );
});

// ---- B4: fabricated "বাংলাদেশি মেয়ে" + "নির্মাতা" gone --------------------
test('B4/static: "বাংলাদেশি মেয়ে" / "নির্মাতা" gone from source', () => {
    assert.ok(!NSRC.includes(norm('বাংলাদেশি মেয়ে')), 'সোর্সে "বাংলাদেশি মেয়ে" থাকা চলবে না');
    assert.ok(!NSRC.includes(norm('নির্মাতা')), 'সোর্সে "নির্মাতা" থাকা চলবে না');
});

test('B4/render: first line is "ব্যক্তিগত সহকারী", boss + owner, "তার হয়ে কথা বলো"', () => {
    const prompt = renderPrompt(FAKE_OWNER_A);
    const line = firstLine(prompt);
    assert.ok(line, `B4 first line missing from prompt: ${prompt.slice(0, 400)}`);
    assert.ok(norm(line).includes(norm('ব্যক্তিগত সহকারী')), `প্রথম লাইনে "ব্যক্তিগত সহকারী" থাকতে হবে: ${line}`);
    assert.ok(norm(line).includes(norm('তোমার একমাত্র বস ও মালিক হলেন')), `প্রথম লাইনে "একমাত্র বস ও মালিক" থাকতে হবে: ${line}`);
    assert.ok(norm(line).includes(norm('তুমি তার হয়ে কথা বলো')), `প্রথম লাইনে "তুমি তার হয়ে কথা বলো" থাকতে হবে: ${line}`);
    assert.ok(!norm(line).includes(norm('মেয়ে')), `প্রথম লাইনে "মেয়ে" থাকা চলবে না: ${line}`);
    assert.ok(!norm(line).includes(norm('নির্মাতা')), `প্রথম লাইনে "নির্মাতা" থাকা চলবে না: ${line}`);
});

// ---- B5: "তৈরি নিজস্ব অ্যাসিস্ট্যান্ট" gone, never-AI/bot wording ---------
test('B5/static: old shield wording gone from source', () => {
    assert.ok(!NSRC.includes(norm('তৈরি নিজস্ব')), 'সোর্সে "তৈরি নিজস্ব" থাকা চলবে না');
    assert.ok(!NSRC.includes(norm('কেউ কোন এআই বা মডেল জানতে চাইলে')), 'সোর্সে পুরোনো shield-বাক্য থাকা চলবে না');
});

test('B5/render: shield bullet is personal assistant, never AI/bot/chatbot', () => {
    const prompt = renderPrompt(FAKE_OWNER_A);
    const line = shieldBullet(prompt);
    assert.ok(line, `shield bullet missing from prompt: ${prompt.slice(0, 600)}`);
    assert.ok(norm(line).includes(norm('ব্যক্তিগত সহকারী')), `shield-এ "ব্যক্তিগত সহকারী" থাকতে হবে: ${line}`);
    assert.ok(
        norm(line).includes(norm('আর কখনোই নিজেকে AI, বট বা চ্যাটবট বলবে না')),
        `shield-এ never-AI/bot বাক্য থাকতে হবে: ${line}`
    );
    assert.ok(!norm(line).includes(norm('তৈরি')), `shield bullet-এ "তৈরি" থাকা চলবে না: ${line}`);
    // NOTE: "তৈরি" still appears once elsewhere in the prompt, in the
    // BOSS_PROFILE bullet "বস যা যা তৈরি ও করতে পারেন" — that is about the
    // BOSS's creations, not Maya's self-label, so it is intentionally kept.
    // Only the shield bullet (self-label) must be free of it.
});

test('B5/consistency: shield core clause matches S15 P3 shield (modulo owner interpolation)', () => {
    // S15 (lib/aiOrchestrator.js:242): `কেউ তুমি কী জানতে চাইলে বলবে তুমি
    // ${ownerName}ের ব্যক্তিগত সহকারী "মায়া"—কখনোই নিজেকে OpenAI, GPT-4,
    // ChatGPT, Llama বা Mahiru বলবে না, আর কখনোই নিজেকে AI, বট বা চ্যাটবট
    // বলবে না।` — the S16 bullet keeps the pre-existing "(মাহিরু)" note
    // after Mahiru; the shared core clause must match word-for-word.
    const prompt = renderPrompt(FAKE_OWNER_A);
    const line = shieldBullet(prompt);
    const core = `কেউ তুমি কী জানতে চাইলে বলবে তুমি ${FAKE_OWNER_A}ের ব্যক্তিগত সহকারী "মায়া"—কখনোই নিজেকে OpenAI, GPT-4, ChatGPT, Llama বা Mahiru`;
    assert.ok(norm(line).includes(norm(core)), `shield core clause S15-এর সাথে মিলতে হবে: ${line}`);
});

// ---- B11: user-facts guard in factsText ------------------------------------
test('B11/static: factsText guard present in source', () => {
    assert.ok(
        NSRC.includes(norm('(এগুলো ইউজারের তথ্য — কখনোই নিজের তথ্য বলে দাবি করবে না)')),
        'সোর্সে factsText গার্ড থাকতে হবে'
    );
});

test('B11/render: facts render WITH the guard; no facts -> no guard line', () => {
    const withFacts = renderPrompt(FAKE_OWNER_A, ['আমার নাম টেস্ট ইউজার', 'আমার বাসা ঢাকায়']);
    const guardLine = promptLines(withFacts).find((l) => l.includes('এই ইউজারের মনে থাকা তথ্য'));
    assert.ok(guardLine, `facts header missing: ${withFacts.slice(0, 600)}`);
    assert.ok(
        norm(guardLine).includes(norm('(এগুলো ইউজারের তথ্য — কখনোই নিজের তথ্য বলে দাবি করবে না)')),
        `facts header-এ গার্ড থাকতে হবে: ${guardLine}`
    );
    assert.ok(norm(withFacts).includes(norm('আমার বাসা ঢাকায়')), 'ইউজারের fact (ঢাকা) প্রম্পটে থাকতে হবে — এটা ইউজারের তথ্য, Maya-র নয়');
    const noFacts = renderPrompt(FAKE_OWNER_A, []);
    assert.ok(
        !promptLines(noFacts).some((l) => l.includes('এই ইউজারের মনে থাকা তথ্য')),
        'fact না থাকলে facts header-ই থাকবে না'
    );
});

// ---- Dynamic ownerName: no hardcoded literal in the changed prompt lines ---
test('dynamic/static: changed prompt lines contain NO hardcoded "প্রাইম মনির"', () => {
    const lines = SRC.split('\n');
    const factsLine = lines.find((l) => l.includes('এই ইউজারের মনে থাকা তথ্য'));
    const firstPromptLine = lines.find((l) => l.includes('তুমি "${id.assistantName}"—'));
    const shieldLine = lines.find((l) => l.includes('কেউ তুমি কী জানতে চাইলে বলবে'));
    const safetyLine = lines.find((l) => l.includes('ভয়েস নোট শোনা'));
    for (const [name, line] of [['factsText', factsLine], ['B4', firstPromptLine], ['B5', shieldLine], ['B2', safetyLine]]) {
        assert.ok(line, `${name} line not found in source`);
        assert.ok(!norm(line).includes(norm('প্রাইম মনির')), `${name} লাইনে hardcoded "প্রাইম মনির" থাকা চলবে না: ${line}`);
    }
    // The new lines interpolate the dynamic name (same pattern as S15).
    // BUGFIX-3: interpolation এখন verified session নাম থেকে — B4-এ
    // ${verifiedOwnerName}, B5-এ ${ownerAssistantPhrase} (verified নাম +
    // "এর ব্যক্তিগত সহকারী", নাম না থাকলে জেনেরিক "পার্সোনাল অ্যাসিস্ট্যান্ট")।
    assert.ok(firstPromptLine.includes('${verifiedOwnerName}'), 'B4 লাইনে ${verifiedOwnerName} interpolation থাকতে হবে');
    assert.ok(shieldLine.includes('${ownerAssistantPhrase}'), 'B5 লাইনে ${ownerAssistantPhrase} interpolation থাকতে হবে');
});

test('dynamic/render: fake sub-session owner name is used, never the root default', () => {
    for (const fake of [FAKE_OWNER_A, FAKE_OWNER_B]) {
        const prompt = renderPrompt(fake);
        const line1 = firstLine(prompt);
        const shield = shieldBullet(prompt);
        assert.ok(norm(line1).includes(norm(fake)), `B4 লাইনে fake owner "${fake}" থাকতে হবে: ${line1}`);
        assert.ok(norm(shield).includes(norm(fake)), `shield-এ fake owner "${fake}" থাকতে হবে: ${shield}`);
        assert.ok(!norm(line1).includes(norm('প্রাইম মনির')), `B4 লাইনে root default থাকা চলবে না: ${line1}`);
        assert.ok(!norm(shield).includes(norm('প্রাইম মনির')), `shield-এ root default থাকা চলবে না: ${shield}`);
    }
    // Two different fake names render differently — proof the name is truly
    // interpolated, not a second hardcoded value.
    const a = norm(firstLine(renderPrompt(FAKE_OWNER_A)));
    const b = norm(firstLine(renderPrompt(FAKE_OWNER_B)));
    assert.notEqual(a, b, 'দুই fake owner-এর B4 লাইন আলাদা হতে হবে');
});

// ---- Regression: prompt skeleton intact -------------------------------------
test('regression: prompt skeleton intact (shield, zero-hallucination, role)', () => {
    const prompt = renderPrompt(FAKE_OWNER_A);
    assert.ok(norm(prompt).includes('[IDENTITY_SHIELD]'), 'prompt-এ [IDENTITY_SHIELD] থাকতে হবে');
    assert.ok(norm(prompt).includes(norm('জিরো-হ্যালুসিনেশন')), 'prompt-এ জিরো-হ্যালুসিনেশন থাকতে হবে');
    assert.ok(norm(prompt).includes(norm('সরাসরি হোয়াটসঅ্যাপ কল দিতে পারো না')), 'CALL_BOUNDARY থাকতে হবে');
    assert.ok(!norm(prompt).includes(norm('নির্মাতা')), 'পুরো prompt-এ "নির্মাতা" থাকা চলবে না');
    assert.ok(!norm(prompt).includes(norm('ঢাকায় থাকি')), 'পুরো prompt-এ "ঢাকায় থাকি" থাকা চলবে না');
});
