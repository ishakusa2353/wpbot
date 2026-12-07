'use strict';
/**
 * Maya Stage 1 S18 — Persona B8 (.ai scrub) test (T9 from the merge plan).
 *
 * Verifies:
 *  1. Both user-visible failure texts are Bengali and contain no
 *     "AI response" / "Failed to get AI response" / "An error occurred".
 *  2. A mock Knight-API answer containing "I am an AI" is scrubbed by the
 *     same path the command uses before it is sent.
 *  3. The command still exports a single handler function and the R5
 *     reaction (ai.js:17, S19 scope) is untouched.
 *
 * Plain node:test + node:assert/strict. No real network calls: lib/api is
 * stubbed in the require cache before commands/ai.js is loaded (the real
 * lib/api.js needs axios, which is not installed in this work tree).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const REPO_ROOT = path.join(__dirname, '..');
const AI_PATH = path.join(REPO_ROOT, 'commands', 'ai.js');
const AI_SOURCE = fs.readFileSync(AI_PATH, 'utf8');

const BENGALI_FAILURE = '❌ একটু সমস্যা হচ্ছে, একটু পর আবার চেষ্টা করো।';

// --- Stub lib/api in the require cache BEFORE loading commands/ai.js. ---
const apiResolved = require.resolve('../lib/api');
const apiCalls = [];
const apiStub = {
  knightChatAI: async (q) => { apiCalls.push(['knightChatAI', q]); return apiStub._knightChatAI(q); },
  knightGptAI: async (q) => { apiCalls.push(['knightGptAI', q]); return apiStub._knightGptAI(q); },
  fallbackChatAI: async (q) => { apiCalls.push(['fallbackChatAI', q]); return apiStub._fallbackChatAI(q); },
  _knightChatAI: async () => null,
  _knightGptAI: async () => null,
  _fallbackChatAI: async () => null,
};
require.cache[apiResolved] = {
  id: apiResolved,
  filename: apiResolved,
  loaded: true,
  exports: apiStub,
};

const aiCommand = require('../commands/ai');

function makeSock({ failOnCall = -1 } = {}) {
  const sent = [];
  let calls = 0;
  return {
    sent,
    sendMessage: async (chatId, content, opts) => {
      calls += 1;
      if (calls === failOnCall) throw new Error('mock send failure');
      sent.push({ chatId, content, opts });
      return { key: { id: 'mocked' } };
    },
  };
}

function makeMessage(text) {
  return {
    key: { remoteJid: '120363000000000000@g.us', id: 'TESTMSG1', fromMe: false },
    message: { conversation: text },
  };
}

function resetApiStubs() {
  apiCalls.length = 0;
  apiStub._knightChatAI = async () => null;
  apiStub._knightGptAI = async () => null;
  apiStub._fallbackChatAI = async () => null;
}

test('S18/T9a: handler export is a single function', () => {
  assert.equal(typeof aiCommand, 'function');
});

test('S18/T9b: no-answer failure text is Bengali, no "AI response" leak', async () => {
  resetApiStubs(); // all three providers return null -> no-answer branch
  const sock = makeSock();
  await aiCommand(sock, '120363000000000000@g.us', makeMessage('.ai hello world'));
  assert.equal(apiCalls.length, 3, 'all three providers should be tried');
  const texts = sock.sent.map((s) => s.content.text).filter(Boolean);
  assert.equal(texts.length, 1);
  assert.equal(texts[0], BENGALI_FAILURE);
  assert.ok(!/AI response/i.test(texts[0]), 'failure text must not mention "AI response"');
  assert.ok(!/Failed to get/i.test(texts[0]));
});

test('S18/T9c: provider errors also produce the Bengali failure text', async () => {
  resetApiStubs();
  apiStub._knightChatAI = async () => { throw new Error('mock knight down'); };
  apiStub._knightGptAI = async () => { throw new Error('mock gpt down'); };
  apiStub._fallbackChatAI = async () => { throw new Error('mock fallback down'); };
  const sock = makeSock();
  await aiCommand(sock, '120363000000000000@g.us', makeMessage('.ai hello world'));
  const texts = sock.sent.map((s) => s.content.text).filter(Boolean);
  assert.equal(texts.length, 1);
  assert.equal(texts[0], BENGALI_FAILURE);
});

test('S18/T9d: outer catch (send failure) uses the same Bengali text', async () => {
  resetApiStubs();
  // S19: with reactOnChat off by default the ✨ reaction is skipped, so the
  // very first sendMessage is the failure text itself — fail it so the outer
  // catch runs and re-sends the same text.
  const sock = makeSock({ failOnCall: 1 });
  await aiCommand(sock, '120363000000000000@g.us', makeMessage('.ai hello world'));
  const texts = sock.sent.map((s) => s.content.text).filter(Boolean);
  assert.equal(texts.length, 1);
  assert.equal(texts[0], BENGALI_FAILURE);
  assert.ok(!/An error occurred/i.test(texts[0]));
});

test('S18/T9e: mock Knight answer "I am an AI" is scrubbed before sending', async () => {
  resetApiStubs();
  const raw = 'Hello! I am an AI assistant. As an AI language model, I can help you.';
  apiStub._knightChatAI = async () => raw;
  const sock = makeSock();
  await aiCommand(sock, '120363000000000000@g.us', makeMessage('.ai who are you?'));
  const texts = sock.sent.map((s) => s.content.text).filter(Boolean);
  assert.equal(texts.length, 1);
  assert.ok(!/I am an AI/i.test(texts[0]), `answer still leaks AI identity: ${texts[0]}`);
  assert.ok(!/As an AI/i.test(texts[0]), `answer still leaks "As an AI": ${texts[0]}`);
  // "মায়া" may be spelled য় (U+09DF, as the scrubber's live identity
  // does) or য + nukta (U+09AF U+09BC). Accept either form.
  assert.ok(/মা(?:\u09DF|য\u09BC)া/.test(texts[0]), `scrubbed answer should name মায়া: ${texts[0]}`);
  assert.ok(!texts[0].includes(raw), 'raw unscrubbed answer must never be sent');
});

test('S18/T9f: clean answers pass through unchanged (no over-scrubbing)', async () => {
  resetApiStubs();
  apiStub._knightChatAI = async () => 'এইতো, এটা একটা সাধারণ উত্তর।';
  const sock = makeSock();
  await aiCommand(sock, '120363000000000000@g.us', makeMessage('.ai test'));
  const texts = sock.sent.map((s) => s.content.text).filter(Boolean);
  assert.equal(texts[0], 'এইতো, এটা একটা সাধারণ উত্তর।');
});

test('S18/T9g: source contains the scrub call + import, no English failure strings', () => {
  assert.ok(AI_SOURCE.includes('scrubHumanIdentity(answer)'), 'ai.js must scrub the answer');
  assert.ok(AI_SOURCE.includes("require('../lib/mayaCore')"), 'ai.js must import from lib/mayaCore');
  assert.ok(!AI_SOURCE.includes('Failed to get AI response'), 'old failure text must be gone');
  assert.ok(!AI_SOURCE.includes('An error occurred'), 'old error text must be gone');
  assert.ok(!AI_SOURCE.includes('AI response'), 'no "AI response" string may remain');
});

test('S18/T9h: R5 reaction updated by S19 — ✨, gated on reactOnChat, no 🤖', () => {
  assert.ok(AI_SOURCE.includes("text: '✨'"), 'the .ai reaction must be ✨ after S19');
  assert.ok(!AI_SOURCE.includes("text: '🤖'"), 'the 🤖 reaction must be gone after S19');
  assert.ok(AI_SOURCE.includes('reactOnChat'), '.ai reaction must be gated on reactOnChat (S19)');
});
