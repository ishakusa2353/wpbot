'use strict';
/**
 * SHOTFIX-I — Chat-reply quality (Humayra, 2026-12-01 11:28–11:29).
 *
 * Exact failures under test:
 *  (I-1) self-contradiction — "খাওয়া দাওয়া করছো" → "হ্যাঁ, খাবার ঠিকমতো।"
 *        then "কি বলো উল্টা পাল্টা কথা" → "না, খাবার ঠিকমতো না।" (1 min apart).
 *  (I-2) mixed address — "Hi" → "হাই! কেমন আছেন?" (আপনি) but "কেমন আছো" →
 *        "আমি ভালোই আছি, তুমিও?" (তুমি): getEffectivePronounStyle re-derived
 *        every turn, no locked form.
 *  (I-3) generic/robotic — "কি করো" → "আমি তোমার সাহায্যে আছি। কোনো প্রশ্ন
 *        বা কাজ থাকলে বলো।", "মানে" → "বুঝতে পারছি, আর কী খবর?".
 *
 * No live LLM calls, no WhatsApp sends. Pure units + real saveMemory /
 * profile / prompt wiring. Run: node --test tests/SHOTFIX_I_chat_quality.test.js
 * (also picked up by tests/run-all.js / npm test).
 *
 * Data hygiene: the suite snapshots the whole data/ tree before running and
 * restores it afterwards (mayaCore writes contact_profiles.json /
 * chatbot_memory.json / chatbot_selfstate.json / lid_map.json on disk).
 * Test contacts use fake 88017000001xx numbers that never collide with real
 * data. LIMIT: no live LLM — the regenerate-once guard path is verified at
 * the unit (detector + reaffirmation) + static-wiring level, not end-to-end.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mayaCore = require(path.join(APP_ROOT, 'lib', 'mayaCore'));
const chatbot = require(path.join(APP_ROOT, 'commands', 'chatbot'));
const memoryEngine = require(path.join(APP_ROOT, 'lib', 'memoryEngine'));

// য়-এর দুই এনকোডিং এক করে নেওয়া (tests/S17-এর মতোই)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');

// ---- data/ snapshot / restore ---------------------------------------------
const DATA_DIR = path.join(APP_ROOT, 'data');
function snapshotTree(dir, base = dir, out = new Map()) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        const rel = path.relative(base, p);
        if (ent.isDirectory()) snapshotTree(p, base, out);
        else if (ent.isFile()) {
            const st = fs.statSync(p);
            out.set(rel, st.size <= 2 * 1024 * 1024 ? fs.readFileSync(p) : null);
        }
    }
    return out;
}
const SNAPSHOT = snapshotTree(DATA_DIR);
function sweepDataDir() {
    const now = snapshotTree(DATA_DIR);
    for (const rel of now.keys()) {
        if (!SNAPSHOT.has(rel)) {
            try { fs.unlinkSync(path.join(DATA_DIR, rel)); } catch {}
        }
    }
    for (const [rel, buf] of SNAPSHOT.entries()) {
        if (buf === null) continue;
        const p = path.join(DATA_DIR, rel);
        try {
            const cur = fs.existsSync(p) ? fs.readFileSync(p) : null;
            if (!cur || !cur.equals(buf)) {
                fs.mkdirSync(path.dirname(p), { recursive: true });
                fs.writeFileSync(p, buf);
            }
        } catch {}
    }
}

function restoreTree() {
    try { mayaCore.flushAllPendingSaves(); } catch {}
    sweepDataDir();
    // Remove directories the run created (best effort, deepest first).
    const dirs = [];
    (function walk(d) {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            if (ent.isDirectory()) { walk(path.join(d, ent.name)); dirs.push(path.join(d, ent.name)); }
        }
    })(DATA_DIR);
    for (const d of dirs.sort((a, b) => b.length - a.length)) {
        try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); } catch {}
    }
}
test.after(() => {
    // In-memory test keys first (so a later flush cannot resurrect them).
    // memoryEngine keeps its own profiles/sessions (data/memory_*.json) and
    // flushes on beforeExit — purge the test chats fully (keepBotSettings:
    // false removes the profile entry) and flush, or the files come back
    // after restoreTree runs.
    const purgeChats = [...TEST_NUMBERS.map(jid), '214400000000001@lid'];
    for (const c of purgeChats) {
        try { mayaCore.clearMemory(c, null); } catch {}
        try { mayaCore.clearSelfState(c, null); } catch {}
        try { memoryEngine.forgetChat(c, { keepBotSettings: false }); } catch {}
    }
    for (const n of TEST_NUMBERS) {
        try { mayaCore.deleteContactRole(jid(n), null); } catch {}
        try { delete mayaCore.getAllProfiles()[n]; } catch {}
    }
    try { mayaCore.flushAllPendingSaves(); } catch {}
    try { memoryEngine.flushMemory(); } catch {}
    restoreTree();
    // Final sweep: memoryEngine.triggerBackgroundSummary (async, queued by
    // recordTurn) can re-dirty its stores after restoreTree; mayaCore's own
    // beforeExit flush runs first (registered at load), so this handler —
    // registered later — runs after it and deletes the leftovers
    // synchronously. No flush happens here, so nothing comes back.
    process.once('beforeExit', () => { try { sweepDataDir(); } catch {} });
});

// ---- helpers ----------------------------------------------------------------
const TEST_NUMBERS = ['8801700000101', '8801700000102', '8801700000103', '8801700000104', '8801700000105', '8801700000106', '8801700000107', '8801700000108', '8801700000109'];
const jid = (n) => `${n}@s.whatsapp.net`;
const msg = (n) => ({ key: { remoteJid: jid(n), fromMe: false } });
const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };
const APNI_TOKENS = ['আপনি', 'আপনার', 'আছেন', 'করেন'];
const BANNED_LINES = ['আমি তোমার সাহায্যে আছি', 'কোনো প্রশ্ন বা কাজ থাকলে বলো', 'কোনো প্রশ্ন থাকলে বলো', 'আর কী খবর?'];

function renderPrompt(opts = {}) {
    return chatbot.buildMayaPrompt({
        isVerifiedOwner: false,
        memoryScopeKey: 'dm:phone:8801700000102',
        role: 'auto',
        style: 'tumi',
        scriptInfo: { mode: 'bn_only' },
        pushName: 'Humayra',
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
        sessionOwnerName: '',
        ...opts
    });
}

// ---- I-1: self-state extraction -------------------------------------------
test('I-1/a: extractSelfClaims — bot\'s own eating claim, positive vs negated', () => {
    const pos = mayaCore.extractSelfClaims('হ্যাঁ, খাবার ঠিকমতো। তুমিও?');
    assert.equal(pos.length, 1, 'one claim expected');
    assert.equal(pos[0].topic, 'eating');
    assert.equal(pos[0].negated, false);
    assert.equal(pos[0].display, 'খাবার ঠিকমতো খেয়েছি');

    const neg = mayaCore.extractSelfClaims('না, খাবার ঠিকমতো না। তুমিও?');
    assert.equal(neg.length, 1, 'one claim expected');
    assert.equal(neg[0].topic, 'eating');
    assert.equal(neg[0].negated, true);
    assert.equal(neg[0].display, 'খাবার ঠিকমতো খাইনি');

    const sleep = mayaCore.extractSelfClaims('ঘুম ভালো হয়েছে, এখন উঠেছি।');
    assert.equal(sleep.length, 1);
    assert.equal(sleep[0].topic, 'sleeping');
    assert.equal(sleep[0].negated, false);
});

test('I-1/b: extractSelfClaims — a question TO the user is never a self-claim', () => {
    assert.deepEqual(mayaCore.extractSelfClaims('তুমি খাবার ঠিকমতো খেয়েছো?'), []);
    assert.deepEqual(mayaCore.extractSelfClaims('তুমি ঘুমিয়েছো?'), []);
    assert.deepEqual(mayaCore.extractSelfClaims('কেমন আছো?'), []);
});

// ---- I-1: exact screenshot exchange ----------------------------------------
const I1_CHAT = '8801700000101';
test('I-1/c: exact exchange — seeded 5 turns, "উল্টা পাল্টা" reply must NOT negate the stored eating claim', () => {
    const m = msg(I1_CHAT);
    const exchanges = [
        ['Hi', 'হাই! কেমন আছো?'],
        ['কি করো', 'এইতো, চ্যাটগুলো দেখছি। তুমি কী করছো এখন?'],
        ['কেমন আছো', 'আমি ভালোই আছি, তুমিও?'],
        ['খাওয়া দাওয়া করছো', 'হ্যাঁ, খাবার ঠিকমতো। তুমিও?'],
        ['কি বলো উল্টা পাল্টা কথা', 'না, খাবার ঠিকমতো না। তুমিও?']
    ];
    // Seed only the first 4 exchanges (the 5th is the CONTRADICTING reply
    // under test — it must never have been stored as a claim).
    for (const [u, a] of exchanges.slice(0, 4)) {
        mayaCore.saveMemory(jid(I1_CHAT), 'user', u, m, 'text');
        mayaCore.saveMemory(jid(I1_CHAT), 'assistant', a, m, 'text');
    }
    const claims = mayaCore.getSelfState(jid(I1_CHAT), jid(I1_CHAT), m);
    const eating = claims.find((c) => c.topic === 'eating');
    assert.ok(eating, 'eating claim must be recorded from the bot\'s own reply');
    assert.equal(eating.negated, false, 'stored claim is positive: খাবার ঠিকমতো');

    // The screenshot's 5th reply contradicts the stored claim → guard fires.
    const badReply = exchanges[4][1];
    const conflict = mayaCore.findSelfContradiction(badReply, claims);
    assert.ok(conflict, 'guard must flag the negation');
    assert.equal(conflict.topic, 'eating');

    // The guard's fallback reaffirms (or neutrally deflects) — never negates.
    const fallback = mayaCore.formatSelfReaffirmation(conflict, 'tumi');
    assert.ok(!norm(fallback).includes(norm('খাবার ঠিকমতো না')), `fallback must not negate: ${fallback}`);
    assert.ok(norm(fallback).includes(norm('খাবার ঠিকমতো খেয়েছি')), `fallback reaffirms: ${fallback}`);
    assert.equal(mayaCore.findSelfContradiction(fallback, claims), null, 'fallback itself must not contradict');

    // A consistent reply passes the guard untouched.
    assert.equal(mayaCore.findSelfContradiction('হ্যাঁ, খাবার ঠিকমতোই খেয়েছি।', claims), null);
    assert.equal(mayaCore.findSelfContradiction('আচ্ছা বলো, কী খবর তোমার?', claims), null);
});

test('I-1/d: user text and owner turns never become self-claims', () => {
    const chat = '8801700000106';
    const m = msg(chat);
    mayaCore.saveMemory(jid(chat), 'user', 'খাবার ঠিকমতো খেয়েছি', m, 'text');
    mayaCore.saveMemory(jid(chat), 'owner', '[প্রাইম মনির নিজে বলেছেন]: খাবার ঠিকমতো খেয়েছি', m, 'text', 'owner');
    assert.deepEqual(mayaCore.getSelfState(jid(chat), jid(chat), m), [], 'no claim from user/owner text');
});

test('I-1/e: claim dies with its turn (12-turn window) and clearMemory wipes it', () => {
    const chat = '8801700000107';
    const m = msg(chat);
    mayaCore.saveMemory(jid(chat), 'assistant', 'হ্যাঁ, খাবার ঠিকমতো।', m, 'text');
    sleepSync(5);
    assert.equal(mayaCore.getSelfState(jid(chat), jid(chat), m).length, 1, 'claim recorded');
    for (let i = 0; i < 12; i++) {
        mayaCore.saveMemory(jid(chat), 'user', `কথা ${i}`, m, 'text');
        mayaCore.saveMemory(jid(chat), 'assistant', `ঠিক আছে ${i}`, m, 'text');
    }
    assert.deepEqual(mayaCore.getSelfState(jid(chat), jid(chat), m), [], 'claim scrolled out with its turn');
    mayaCore.saveMemory(jid(chat), 'assistant', 'ঘুম ভালো হয়েছে।', m, 'text');
    assert.equal(mayaCore.getSelfState(jid(chat), jid(chat), m).length, 1, 'new claim recorded');
    mayaCore.clearMemory(jid(chat), m);
    assert.deepEqual(mayaCore.getSelfState(jid(chat), jid(chat), m), [], 'clearMemory wipes self-state too');
});

test('I-1/f: disk reload in a fresh process — claim survives (incl. LID↔phone key split)', () => {
    const chat = I1_CHAT;
    const lidJid = '214400000000001@lid';
    // Register LID→phone, then save the claim under the LID key.
    mayaCore.registerLidMapping({ key: { remoteJid: lidJid, remoteJidAlt: jid(chat) } });
    mayaCore.saveMemory(lidJid, 'assistant', 'হ্যাঁ, খাবার ঠিকমতো।', { key: { remoteJid: lidJid, remoteJidAlt: jid(chat), fromMe: false } }, 'text');
    mayaCore.flushAllPendingSaves();
    const out = execFileSync(process.execPath, ['-e',
        `process.chdir(${JSON.stringify(APP_ROOT)});` +
        `const m = require(${JSON.stringify(path.join(APP_ROOT, 'lib', 'mayaCore'))});` +
        `console.log(JSON.stringify(m.getSelfState(${JSON.stringify(jid(chat))}, ${JSON.stringify(jid(chat))}, null)));` +
        `process.exit(0);`
    ], { cwd: APP_ROOT, encoding: 'utf8', timeout: 60000 });
    const claims = JSON.parse(out.trim().split('\n').pop());
    const eating = claims.find((c) => c.topic === 'eating');
    assert.ok(eating, `fresh process must reload the claim via the phone key: ${out}`);
    assert.equal(eating.negated, false);
});

// ---- I-2: pronoun auto-lock -------------------------------------------------
test('I-2/a: fresh profile — lock engages on first evidence turn and never flips back', () => {
    const chat = '8801700000102';
    const s = jid(chat);
    const m = msg(chat);

    // Turn 1 "Hi": zero pronoun evidence → pre-existing stranger default.
    // (Documented, NOT changed by this fix: changing the global default for
    // every new contact is out of scope — the lock engages on evidence.)
    mayaCore.analyzePronounStyle(s, 'Hi', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'apni');

    // Turn 2 "কেমন আছো": tumi evidence → derived tumi AND locked.
    mayaCore.analyzePronounStyle(s, 'কেমন আছো', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi');
    assert.equal(mayaCore.getAllProfiles()[chat].lockedStyle, 'tumi', 'lockedStyle persisted');

    // Turn 3 "কি করো": identical to turn 2.
    mayaCore.analyzePronounStyle(s, 'কি করো', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi');

    // Flip-back resistance: apni-form input AFTER the lock — even enough
    // to dominate the scores (apni 1.8 > tumi 1.2) — changes nothing.
    // (Register lock: the informal register is frozen; only .style moves it.)
    mayaCore.analyzePronounStyle(s, 'আপনি কেমন আছেন', false, s, m);
    mayaCore.analyzePronounStyle(s, 'আপনি কি করেন', false, s, m);
    mayaCore.analyzePronounStyle(s, 'আপনি কোথায় থাকেন', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi');
    assert.equal(mayaCore.getAllProfiles()[chat].lockedStyle, 'tumi');

    // Locked-form replies carry no আপনি tokens.
    const locked = mayaCore.enforcePronounLock('হাই! কেমন আছেন? আপনি কী করেন?', 'tumi');
    for (const t of APNI_TOKENS) assert.ok(!norm(locked).includes(norm(t)), `no ${t} in locked reply: ${locked}`);
    assert.equal(mayaCore.detectPronounMismatch(locked, 'tumi').mismatched, false);
});

test('I-2/a2: register lock — informal family still tracks scores (S25/2 parity)', () => {
    const chat = '8801700000109';
    const s = jid(chat);
    const m = msg(chat);
    // 4× তুই (close_friend) → 'tui' (lock engages, register informal).
    for (const text of ['তুই কি করিস?', 'তুই আসবি তো?', 'তোর খবর কি?', 'তুই কোথায়?']) {
        mayaCore.analyzePronounStyle(s, text, false, s, m);
    }
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'close_friend', m), 'tui');
    // +4× তুমি → mixed → 'tumi_tui' (the lock freezes the register, not
    // the exact form — S25/2 behaviour preserved).
    for (const text of ['তুমি কেমন আছো?', 'তুমি আসবে?', 'তোমার খবর কি?', 'তুমি কি করো?']) {
        mayaCore.analyzePronounStyle(s, text, false, s, m);
    }
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'close_friend', m), 'tumi_tui');
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi', 'same scores clamp to তুমি in default role');
});

test('I-2/b: all-tumi sequence — identical style across every turn', () => {
    const chat = '8801700000105';
    const s = jid(chat);
    const m = msg(chat);
    const styles = [];
    for (const text of ['কেমন আছো', 'কি করো', 'খাওয়া দাওয়া করছো']) {
        mayaCore.analyzePronounStyle(s, text, false, s, m);
        styles.push(mayaCore.getEffectivePronounStyle(s, s, 'auto', m));
    }
    assert.deepEqual(styles, ['tumi', 'tumi', 'tumi']);
});

test('I-2/c: role gf preset — turn 1 is already তুমি', () => {
    const chat = '8801700000103';
    const s = jid(chat);
    const m = msg(chat);
    mayaCore.setContactRole(s, 'gf', m);
    assert.equal(mayaCore.getContactRole(s, s, m), 'gf');
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'gf', m), 'tumi', 'gf turn 1 must already be তুমি');
    mayaCore.analyzePronounStyle(s, 'Hi', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'gf', m), 'tumi');
});

test('I-2/d: only an explicit .style override changes the locked form', () => {
    const chat = '8801700000108';
    const s = jid(chat);
    const m = msg(chat);
    mayaCore.analyzePronounStyle(s, 'কেমন আছো', false, s, m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi', 'precondition: locked tumi');
    mayaCore.setManualPronounStyle(s, 'apni', m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'apni', 'manual override wins');
    mayaCore.setManualPronounStyle(s, 'auto', m);
    assert.equal(mayaCore.getEffectivePronounStyle(s, s, 'auto', m), 'tumi', 'clearing manual re-derives (scores still tumi) and re-locks');
    assert.equal(mayaCore.getAllProfiles()[chat].lockedStyle, 'tumi');
});

test('I-2/e: post-generation detector catches lock leftovers (future-tense আপনি)', () => {
    assert.equal(mayaCore.detectPronounMismatch('তুমি কী করো?', 'tumi').mismatched, false);
    assert.equal(mayaCore.detectPronounMismatch('আপনি কী করবেন?', 'tumi').mismatched, true, 'করবেন is not in the lock triples');
    assert.equal(mayaCore.detectPronounMismatch('আপনি কেমন আছেন?', 'tumi').mismatched, true);
    assert.equal(mayaCore.detectPronounMismatch('তুমি কী করো?', 'apni').mismatched, true);
    // "দিন" as a noun (day) must NOT trip the detector.
    assert.equal(mayaCore.detectPronounMismatch('ভালো দিন কাটুক তোমার!', 'tumi').mismatched, false);
    // Locked-form canned fallback is in-form.
    const fb = mayaCore.getLockedFormFallbackReply('tumi');
    assert.equal(mayaCore.detectPronounMismatch(fb, 'tumi').mismatched, false);
    assert.ok(fb.includes('বলবে'));
    assert.equal(mayaCore.getLockedFormFallbackReply('apni').includes('বলবেন'), true);
});

test('I-2/f: জান/বাবু vocative is stripped post-generation, the verb জান is kept', () => {
    assert.ok(!norm(mayaCore.sanitizeHumanReply('জান, কেমন আছো?')).includes(norm('জান')), 'leading vocative stripped');
    assert.ok(!norm(mayaCore.sanitizeHumanReply('কেমন আছো, জান?')).includes(norm('জান')), 'trailing vocative stripped');
    assert.ok(!norm(mayaCore.sanitizeHumanReply('আরে জান, বলো')).includes(norm('জান')), 'interjection vocative stripped');
    assert.ok(norm(mayaCore.sanitizeHumanReply('তুমি কি জান?')).includes(norm('জান')), 'verb জান? kept');
    assert.ok(norm(mayaCore.sanitizeHumanReply('আমি জানি, তুমি ব্যস্ত')).includes(norm('জানি')), 'verb জানি kept');
    assert.ok(!norm(mayaCore.sanitizeHumanReply('Jan, kemon acho?')).includes('Jan'), 'Roman vocative stripped');
});

// ---- I-2/I-3: prompt ---------------------------------------------------------
test('I-2/g + I-3/a: buildMayaPrompt — locked-form line, small-talk rules, few-shot, self-consistency rule 9', () => {
    const p = norm(renderPrompt({ lockedStyle: 'tumi', selfStateBlock: '[SELF_STATE — আগের উত্তরে নিজের সম্পর্কে যা বলেছো (এর বিরোধী কিছু বলবে না)]:\n- খাওয়া: খাবার ঠিকমতো খেয়েছি' }));
    assert.ok(p.includes(norm('লক করা সম্বোধন')), 'locked-form line present');
    assert.ok(p.includes(norm('তুমি"-এ লক করা (পরিবর্তন নিষেধ)')), 'locked line names তুমি + পরিবর্তন নিষেধ');
    assert.ok(p.includes(norm('[SELF_STATE')), 'self-state block injected');
    assert.ok(p.includes(norm('খাবার ঠিকমতো খেয়েছি')), 'stored claim in prompt');
    assert.ok(p.includes(norm('তার বিরোধী কিছু বলবে না')), 'rule 9 self-consistency present');
    assert.ok(p.includes(norm('আমি তোমার সাহায্যে আছি')) && p.includes(norm('বলবে না')), 'boilerplate ban present');
    assert.ok(p.includes(norm('আর কী খবর?')) && p.includes(norm('জেনেরিক প্রশ্ন নয়')), 'generic follow-up ban present');
    assert.ok(p.includes(norm('কি করো')) && p.includes(norm('চ্যাটগুলো দেখছি')), 'few-shot small-talk example present');
    assert.ok(p.includes(norm('মানে')) && p.includes(norm('খুলে বলো')), 'few-shot মানে example present');

    const unlocked = norm(renderPrompt({ lockedStyle: '' }));
    assert.ok(!unlocked.includes(norm('লক করা সম্বোধন')), 'no locked line before any lock');
});

// ---- I-3: offline bank ------------------------------------------------------
test('I-3/b: offline bank — "কি করো"/"মানে" never emit the banned lines, ≤2 lines, thread-specific follow-up', () => {
    const scopeKey = 'dm:phone:8801700000104';
    for (const [text, lastAssistant] of [
        ['কি করো', ''],
        ['কি করো', 'খাবার ঠিকমতো খেয়েছি।'],
        ['মানে', ''],
        ['মানে', 'খাবার ঠিকমতো খেয়েছি।'],
        ['অন্য কিছু বলছিলাম', 'খাবার ঠিকমতো খেয়েছি।']
    ]) {
        const reply = mayaCore.getOfflineSmartReply(text, 'auto', 'tumi', false, false, scopeKey, lastAssistant);
        for (const banned of BANNED_LINES) {
            assert.ok(!norm(reply).includes(norm(banned)), `"${text}" (hist: ${lastAssistant ? 'yes' : 'no'}) must not emit banned line, got: ${reply}`);
        }
        assert.ok(reply.split('\n').filter(Boolean).length <= 2, `small-talk ≤2 lines, got: ${reply}`);
    }
    // With history, "মানে" grounds the follow-up in the thread (not generic).
    const threaded = mayaCore.getOfflineSmartReply('মানে', 'auto', 'tumi', false, false, scopeKey, 'খাবার ঠিকমতো খেয়েছি।');
    assert.ok(norm(threaded).includes(norm('খাবার')), `threaded reply grounds in last turn: ${threaded}`);
    assert.ok(norm(threaded).includes(norm('কী বলতে চাইছিলে')), `threaded reply asks a specific follow-up: ${threaded}`);
    // With a stored eating claim, "কি করো" stays NEUTRAL (D-4 / S23b:
    // this branch never states the bot's own state — stored or not).
    const m = msg('8801700000104');
    mayaCore.saveMemory(jid('8801700000104'), 'assistant', 'হ্যাঁ, খাবার ঠিকমতো।', m, 'text');
    const withClaim = mayaCore.getOfflineSmartReply('কি করো', 'auto', 'tumi', false, false, scopeKey, '');
    assert.ok(!/খেয়েছি|ঘুম|বিশ্রাম|খাওয়া শেষ/.test(withClaim), `stored claim is NOT restated in the কি করো branch: ${withClaim}`);
    // Fresh (no claim, no history): neutral D-4 deflection, no invented state.
    const fresh = mayaCore.getOfflineSmartReply('কি করো', 'auto', 'tumi', false, false, 'dm:phone:8801700000999', '');
    assert.ok(!/খেয়েছি|ঘুম|বিশ্রাম/.test(fresh), `fresh reply invents no state: ${fresh}`);
});

test('I-3/c: Roman rewrite context — last 2 turns, pure helper (no AI call)', () => {
    const ctx = mayaCore.buildBanglishRewriteContext([
        { role: 'user', text: 'খাওয়া দাওয়া করছো' },
        { role: 'assistant', text: 'হ্যাঁ, খাবার ঠিকমতো।' },
        { role: 'user', text: 'কি বলো উল্টা পাল্টা কথা' }
    ]);
    assert.ok(ctx.includes('খাবার ঠিকমতো'), 'last assistant turn in context');
    assert.ok(ctx.includes('কি বলো উল্টা পাল্টা কথা'), 'latest user turn in context');
    assert.ok(!ctx.includes('খাওয়া দাওয়া করছো'), 'only last 2 turns kept');
    assert.equal(mayaCore.buildBanglishRewriteContext([]), '');
    assert.equal(mayaCore.buildBanglishRewriteContext(null), '');
});

// ---- I-3: wiring (static, like S16b/6d) --------------------------------------
test('I-3/d: runChatProcessing wiring — self-state + lock into prompt, last assistant turn to offline, extended log', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');
    const callIdx = src.indexOf('systemPrompt = buildMayaPrompt({');
    assert.ok(callIdx !== -1, 'buildMayaPrompt call site found');
    const callBlock = src.slice(callIdx, callIdx + 900);
    assert.ok(callBlock.includes('lockedStyle'), 'call site passes lockedStyle');
    assert.ok(callBlock.includes('selfStateBlock'), 'call site passes selfStateBlock');

    assert.ok(src.includes('lastAssistantTurn?.text'), 'offline bank receives last assistant turn');
    assert.ok(src.includes("hist:${history.length} | offline:${aiText ? 'NO' : 'YES'}"), '[MAYA-CHAT] log extended with hist + offline');

    const guardIdx = src.indexOf('regenerateWithNote');
    assert.ok(guardIdx !== -1, 'regen helper present');
    const guardBlock = src.slice(guardIdx, guardIdx + 4200);
    assert.ok(guardBlock.includes('findSelfContradiction'), 'self-consistency guard present');
    assert.ok(guardBlock.includes('formatSelfReaffirmation'), 'reaffirmation fallback present');
    assert.ok(guardBlock.includes('detectPronounMismatch'), 'pronoun-mismatch guard present');
    assert.ok(guardBlock.includes('getLockedFormFallbackReply'), 'locked-form canned fallback present');

    assert.ok(src.includes('enforceReplyLanguage(cleanReply, \'banglish_reply\', style, history)'), 'banglish rewrite receives history');
});
