'use strict';
/**
 * Maya Hotfix P1 (2026-11-29) — owner fromMe must not enter the contact's LLM history as Maya.
 *
 * Bug (live): the owner manually messaged in a business contact's DM; the
 * owner's words were recorded as an 'assistant' turn
 * ("[প্রাইম মনির নিজে বলেছেন]: ..."), so the next time the contact wrote,
 * the LLM saw Maya "saying" the boss's words and asked the contact
 * "Ami to boss-er sathe kotha bolchi, apni ki boss?".
 * Fix:
 *  - commands/chatbot.js (fromMe branch): owner's manual message is now
 *    recorded with role 'owner' (saveMemory …, 'owner', …, 'owner').
 *  - lib/memoryEngine.js recordTurn: 'owner' role is preserved (not coerced
 *    to 'user'); getPromptHistory EXCLUDES owner turns from the LLM prompt
 *    history (they stay in stored memory for digest/summary).
 *  - lib/mayaCore.js saveMemory/getMemory: origin passthrough + same
 *    exclusion for non-owner contexts.
 *
 * Plain node:test + node:assert/strict. Requires the REAL lib/memoryEngine
 * module (all its requires are try/catch-guarded) with tmp profile/session
 * files, plus a source-level check on commands/chatbot.js. No live sends,
 * no real data/ touched. Run: node tests/ownerHistory.role.test.js
 * (also picked up by tests/run-all.js / npm test).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { MemoryEngine } = require(path.join(APP_ROOT, 'lib', 'memoryEngine'));

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-p1-'));
after(() => { try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {} });

function freshEngine() {
    return new MemoryEngine({
        profilesFile: path.join(TMP_DIR, `profiles-${Date.now()}-${Math.random()}.json`),
        sessionsFile: path.join(TMP_DIR, `sessions-${Date.now()}-${Math.random()}.json`)
    });
}

const CONTACT = '8801949787846@s.whatsapp.net';

test('P2-1 owner turn is stored but EXCLUDED from the contact LLM history', () => {
    const me = freshEngine();
    me.recordTurn(CONTACT, { role: 'user', text: 'Vai check koren' });
    me.recordTurn(CONTACT, {
        role: 'owner',
        text: '[প্রাইম মনির নিজে বলেছেন]: ঠিক আছে, দেখছি',
        origin: 'owner'
    });
    me.recordTurn(CONTACT, { role: 'assistant', text: 'জি, বলেন' });
    me.recordTurn(CONTACT, { role: 'user', text: 'ধন্যবাদ' });

    const hist = me.getPromptHistory(CONTACT);
    assert.deepStrictEqual(hist.map((t) => t.role), ['user', 'assistant', 'user']);
    assert.ok(!hist.some((t) => String(t.text || '').includes('নিজে বলেছেন')));
    assert.ok(!hist.some((t) => String(t.text || '').includes('দেখছি')));
});

test('P2-2 owner turn stays in stored memory (digest/summary still see it)', () => {
    const me = freshEngine();
    me.recordTurn(CONTACT, { role: 'user', text: 'Vai check koren' });
    me.recordTurn(CONTACT, {
        role: 'owner',
        text: '[প্রাইম মনির নিজে বলেছেন]: ঠিক আছে, দেখছি',
        origin: 'owner'
    });
    const stored = me.sessionStore[CONTACT].turns;
    assert.strictEqual(stored.length, 2);
    assert.strictEqual(stored[1].role, 'owner');
    assert.strictEqual(stored[1].origin, 'owner');
});

test('P2-3 owner-only history returns empty (no crash, no leak)', () => {
    const me = freshEngine();
    me.recordTurn(CONTACT, {
        role: 'owner',
        text: '[প্রাইম মনির নিজে বলেছেন]: ঠিক আছে',
        origin: 'owner'
    });
    assert.deepStrictEqual(me.getPromptHistory(CONTACT), []);
});

test('P2-4 role normalization unchanged: model → assistant, user stays user', () => {
    const me = freshEngine();
    me.recordTurn(CONTACT, { role: 'model', text: 'model reply' });
    me.recordTurn(CONTACT, { role: 'user', text: 'user msg' });
    const stored = me.sessionStore[CONTACT].turns;
    assert.deepStrictEqual(stored.map((t) => t.role), ['assistant', 'user']);
});

test('P2-5 chatbot.js fromMe branch records owner words with role owner (source-level)', () => {
    const src = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');
    assert.ok(
        src.includes("saveMemory(chatId, 'owner', `[${getIdentity().ownerName} নিজে বলেছেন]"),
        'fromMe branch must saveMemory with role owner'
    );
    assert.ok(
        !src.includes("saveMemory(chatId, 'assistant', `[${getIdentity().ownerName} নিজে বলেছেন]"),
        'old assistant-role recording of owner words must be gone'
    );
});

test('P2-6 full reported sequence: owner msg then contact msg → history has no owner turn', () => {
    const me = freshEngine();
    // Owner manually messages first (fromMe), then the contact replies.
    me.recordTurn(CONTACT, {
        role: 'owner',
        text: '[প্রাইম মনির নিজে বলেছেন]: হ্যাঁ বলেন, কী লাগবে?',
        origin: 'owner'
    });
    me.recordTurn(CONTACT, { role: 'user', text: 'Vai check koren' });
    const hist = me.getPromptHistory(CONTACT);
    assert.strictEqual(hist.length, 1);
    assert.strictEqual(hist[0].role, 'user');
    assert.strictEqual(hist[0].text, 'Vai check koren');
});
