'use strict';
// Maya Stage 1 S3 — Gemini AQ. 403 fix (AI-Studio keys to native endpoint).
// Plain node:test + node:assert/strict. No real network calls: global fetch
// is stubbed per test and restored afterwards. Fake keys only — never real
// credentials (AQ./AIza prefixes + filler, ≥16 printable chars so
// classifyGeminiKey() accepts them).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const { AIOrchestrator, classifyGeminiKey } = require(path.join(APP_ROOT, 'lib/aiOrchestrator'));

const AQ_KEY = 'AQ.' + 'a'.repeat(20); // AI-Studio-issued key (was routed to Vertex -> 403)
const AIZA_KEY = 'AIza' + 'b'.repeat(20);
const NATIVE_HOST = 'generativelanguage.googleapis.com';
const VERTEX_HOST = 'aiplatform.googleapis.com';

function stubFetch(handler) {
  const orig = global.fetch;
  global.fetch = handler;
  return () => { global.fetch = orig; };
}

function okJson(body) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

test('discovery: AQ. key is NOT filtered out (flash model discovered via native endpoint)', async () => {
  const calls = [];
  const restore = stubFetch(async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {} });
    return okJson({
      models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }
      ]
    });
  });
  try {
    const orch = new AIOrchestrator();
    orch.setApiKeys({ geminiKeys: [AQ_KEY], autoDiscover: false });
    const models = await orch.discoverModels(true);
    assert.ok(models.gemini.includes('gemini-2.5-flash'),
      `AQ.-discovered flash model missing; models.gemini=${JSON.stringify(models.gemini)}`);
    // The discovery request itself must have used the AQ key on the native endpoint.
    const geminiCalls = calls.filter((c) => c.url.includes(NATIVE_HOST));
    assert.equal(geminiCalls.length, 1, `expected 1 native discovery call, got ${calls.length}`);
    assert.equal(geminiCalls[0].headers['x-goog-api-key'], AQ_KEY);
    assert.ok(!geminiCalls[0].url.includes(VERTEX_HOST));
  } finally {
    restore();
  }
});

test('discovery: AIza key still discovered (regression)', async () => {
  const restore = stubFetch(async () => okJson({
    models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }]
  }));
  try {
    const orch = new AIOrchestrator();
    orch.setApiKeys({ geminiKeys: [AIZA_KEY], autoDiscover: false });
    const models = await orch.discoverModels(true);
    assert.ok(models.gemini.includes('gemini-2.5-flash'));
  } finally {
    restore();
  }
});

test('callGemini: AQ. key routes to native endpoint with x-goog-api-key header (no Vertex)', async () => {
  const calls = [];
  const restore = stubFetch(async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {}, method: opts?.method });
    return okJson({
      candidates: [{ content: { parts: [{ text: 'hello from gemini' }] } }],
      usageMetadata: { promptTokenCount: 1 }
    });
  });
  try {
    const orch = new AIOrchestrator();
    const out = await orch.callGemini({
      key: AQ_KEY, model: 'gemini-2.5-flash', systemPrompt: '', history: [],
      userText: 'hi', encodedMedia: [], temperature: 0.7, maxTokens: 100,
      jsonMode: false, timeoutMs: 5000
    });
    assert.equal(out.text, 'hello from gemini');
    assert.equal(out.keyType, 'vertex_express'); // label kept for stats/logging only
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, `https://${NATIVE_HOST}/v1beta/models/gemini-2.5-flash:generateContent`);
    assert.ok(!call.url.includes(VERTEX_HOST), `must not route to Vertex: ${call.url}`);
    assert.ok(!call.url.includes('?key='), `key must not be in query string: ${call.url}`);
    assert.equal(call.headers['x-goog-api-key'], AQ_KEY);
    assert.equal(call.headers['Content-Type'], 'application/json');
  } finally {
    restore();
  }
});

test('callGemini: AIza key still routes to native endpoint with x-goog-api-key header', async () => {
  const calls = [];
  const restore = stubFetch(async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {} });
    return okJson({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
  });
  try {
    const orch = new AIOrchestrator();
    const out = await orch.callGemini({
      key: AIZA_KEY, model: 'gemini-2.5-flash', systemPrompt: '', history: [],
      userText: 'hi', encodedMedia: [], temperature: 0.7, maxTokens: 100,
      jsonMode: false, timeoutMs: 5000
    });
    assert.equal(out.text, 'ok');
    assert.equal(out.keyType, 'ai_studio');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `https://${NATIVE_HOST}/v1beta/models/gemini-2.5-flash:generateContent`);
    assert.equal(calls[0].headers['x-goog-api-key'], AIZA_KEY);
  } finally {
    restore();
  }
});

test('callGemini: AQ. key HTTP error is labelled Gemini-AQ (not VertexGemini)', async () => {
  const restore = stubFetch(async () => ({
    ok: false, status: 403,
    text: async () => 'PERMISSION_DENIED',
    json: async () => ({})
  }));
  try {
    const orch = new AIOrchestrator();
    await assert.rejects(
      orch.callGemini({
        key: AQ_KEY, model: 'gemini-2.5-flash', systemPrompt: '', history: [],
        userText: 'hi', encodedMedia: [], temperature: 0.7, maxTokens: 100,
        jsonMode: false, timeoutMs: 5000
      }),
      (err) => {
        assert.equal(err.status, 403);
        assert.match(err.message, /^Gemini-AQ HTTP 403:/);
        return true;
      }
    );
  } finally {
    restore();
  }
});

test('classifyGeminiKey: AQ. still classifies as vertex_express label, AIza as ai_studio', () => {
  assert.equal(classifyGeminiKey(AQ_KEY), 'vertex_express');
  assert.equal(classifyGeminiKey(AIZA_KEY), 'ai_studio');
});
