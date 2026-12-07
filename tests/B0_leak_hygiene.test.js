'use strict';
/**
 * Maya Stage 3 Phase B — B0 leak hygiene.
 *
 * Verifies:
 *  1. The pairing-code log line in lib/sessionManager.js never interpolates
 *     the real code (masked label only — P0 fix).
 *  2. No `logSub('PAIRING', ...)` / `console.log` call in sessionManager.js
 *     references the `code` variable.
 *  3. .gitignore lists data/voice_prefs.json + data/dynamic_owners.json.
 *
 * Plain node:test + node:assert/strict. No repo files are written.
 * Note: this is a source-level guard — the runtime log-output check
 * (8-digit code never appears in a captured log) belongs to Phase H E2E.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const REPO_ROOT = path.join(__dirname, '..');
const SM_PATH = path.join(REPO_ROOT, 'lib', 'sessionManager.js');
const GITIGNORE_PATH = path.join(REPO_ROOT, '.gitignore');

test('B0: pairing-code log line is masked (no code interpolation)', () => {
  const src = fs.readFileSync(SM_PATH, 'utf8');
  // The old line was: logSub('PAIRING', `Code ready for +${cleanPhone}: ${code}`, ...)
  assert.ok(!src.includes('Code ready for +${cleanPhone}: ${code}'),
    'plaintext pairing-code log line still present');
  assert.ok(src.includes('Code ready (pairing code sent to owner'),
    'masked pairing-code log label missing');
});

test('B0: no PAIRING log call interpolates the code variable', () => {
  const src = fs.readFileSync(SM_PATH, 'utf8');
  const pairingLogs = src.split('\n').filter((l) => l.includes("logSub('PAIRING'"));
  assert.ok(pairingLogs.length > 0, 'no PAIRING log lines found (guard broken?)');
  for (const line of pairingLogs) {
    assert.ok(!line.includes('${code}'),
      `PAIRING log line interpolates the code variable: ${line.trim()}`);
  }
});

test('B0: no console.log of a pairing code anywhere in sessionManager.js', () => {
  const src = fs.readFileSync(SM_PATH, 'utf8');
  const lines = src.split('\n');
  for (const line of lines) {
    if (line.includes('console.log') && /pairing/i.test(line)) {
      assert.ok(!line.includes('${code}'), `console.log leaks pairing code: ${line.trim()}`);
    }
  }
});

test('B0: .gitignore lists the two new runtime data paths', () => {
  const content = fs.readFileSync(GITIGNORE_PATH, 'utf8');
  assert.ok(content.includes('data/voice_prefs.json'), '.gitignore missing data/voice_prefs.json');
  assert.ok(content.includes('data/dynamic_owners.json'), '.gitignore missing data/dynamic_owners.json');
});
