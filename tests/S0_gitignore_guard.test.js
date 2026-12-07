'use strict';
/**
 * Maya Stage 1 S0 — .gitignore guard test (C-9).
 *
 * Verifies:
 *  1. .gitignore contains the two new C-9 entries
 *     (`data/tenants/`, `data/buttonTokenSecret.json`).
 *  2. All H2 (Phase 5) runtime-user-data entries are still present.
 *  3. The two new paths match the .gitignore patterns (textual pattern
 *     check — the work dir has no .git, so `git check-ignore` is unavailable).
 *  4. (A0, Stage 3 Phase A) .gitignore contains `data/plugins/` and the
 *     per-plugin manifest/state paths match that pattern.
 *
 * Plain node:test + node:assert/strict. No repo files are written.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const REPO_ROOT = path.join(__dirname, '..');
const GITIGNORE_PATH = path.join(REPO_ROOT, '.gitignore');

// H2 (Phase 5) entries — must never be removed (mirrors the CI guard list
// in .github/workflows/maya-ci.yml RUNTIME_USER_DATA_FILES).
const H2_ENTRIES = [
  'data/chatbot_memory.json',
  'data/chatbot_roles.json',
  'data/leads.json',
  'data/messageCount.json',
  'data/owner.json',
  'data/ownerIdentity.json',
  'data/premium.json',
  'data/userGroupData.json',
  'data/warnings.json',
  'baileys_store.json',
];

// C-9 (Stage 1 S0) entries — new runtime data that must stay untracked.
const C9_ENTRIES = [
  'data/tenants/',
  'data/buttonTokenSecret.json',
];

// A0 (Stage 3 Phase A) entries — per-plugin manifest + data (never commit).
const A0_ENTRIES = [
  'data/plugins/',
];

// B0 (Phase B) entries — runtime user data that must stay untracked.
const B0_ENTRIES = [
  'data/voice_prefs.json',
  'data/dynamic_owners.json',
];

// D1-4 (Final Directive §1) entries — identity runtime data (never commit).
const D1_4_ENTRIES = [
  'data/identity_graph.json',
  'data/pending_root_lids.json',
  'data/lid_map.json',
];

// U1 (3 upgrades) entries — error-reporter disk ledger (never commit).
const U1_ENTRIES = [
  'data/maya_error_reports.json',
];

// Minimal gitignore-pattern matcher for the patterns used in this repo:
//  - a pattern ending in '/' matches any path under that directory
//  - any other pattern matches the exact relative path (or a path ending
//    in '/<pattern>' — gitignore patterns without a slash match at any depth)
function patternMatches(pattern, relPath) {
  const p = pattern.trim();
  if (!p || p.startsWith('#')) return false;
  if (p.endsWith('/')) {
    return relPath.startsWith(p) || relPath === p.slice(0, -1);
  }
  if (!p.includes('/')) {
    return relPath === p || relPath.endsWith(`/${p}`);
  }
  return relPath === p;
}

function readGitignorePatterns() {
  const content = fs.readFileSync(GITIGNORE_PATH, 'utf8');
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

test('C-9: .gitignore contains data/tenants/ and data/buttonTokenSecret.json', () => {
  const patterns = readGitignorePatterns();
  for (const entry of C9_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing C-9 entry: ${entry}`);
  }
});

test('H2: all Phase 5 runtime-user-data entries still present in .gitignore', () => {
  const patterns = readGitignorePatterns();
  for (const entry of H2_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore lost H2 entry: ${entry}`);
  }
});

test('C-9: new runtime paths match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  const runtimePaths = [
    'data/tenants/root/state.json',
    'data/tenants/8801869332798/state.json',
    'data/tenants/8801869332798/owner_brain.json',
    'data/buttonTokenSecret.json',
  ];
  for (const rel of runtimePaths) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

test('C-9: H2 runtime paths still match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of H2_ENTRIES) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `H2 runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

test('A0: .gitignore contains data/plugins/', () => {
  const patterns = readGitignorePatterns();
  for (const entry of A0_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing A0 entry: ${entry}`);
  }
});

test('A0: plugin runtime paths match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  const runtimePaths = [
    'data/plugins/example/plugin.json',
    'data/plugins/example/state.json',
  ];
  for (const rel of runtimePaths) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

test('U1: .gitignore contains data/maya_error_reports.json', () => {
  const patterns = readGitignorePatterns();
  for (const entry of U1_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing U1 entry: ${entry}`);
  }
});

test('U1: reporter ledger path matches the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of U1_ENTRIES) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

test('B0: .gitignore contains data/voice_prefs.json and data/dynamic_owners.json', () => {
  const patterns = readGitignorePatterns();
  for (const entry of B0_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing B0 entry: ${entry}`);
  }
});

test('B0: new runtime paths match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of B0_ENTRIES) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

test('D1-4: .gitignore contains identity runtime data (identity_graph, pending_root_lids, lid_map)', () => {
  const patterns = readGitignorePatterns();
  for (const entry of D1_4_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing D1-4 entry: ${entry}`);
  }
});

test('D1-4: identity runtime paths match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of D1_4_ENTRIES) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

// D2-5 (§2, cutover) — audit trail-ও runtime data (never commit)।
const D2_5_ENTRIES = ['data/graph_cutover_audit.json'];

test('D2-5: .gitignore contains graph cutover audit trail', () => {
  const patterns = readGitignorePatterns();
  for (const entry of D2_5_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing D2-5 entry: ${entry}`);
  }
});

test('D2-5: cutover audit path matches the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of D2_5_ENTRIES) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

// D7-2 (§7, safe backup) — local backup output is runtime data (never commit)।
const D7_2_ENTRIES = ['data/backups/'];

test('D7-2: .gitignore contains local safe-backup output dir', () => {
  const patterns = readGitignorePatterns();
  for (const entry of D7_2_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing D7-2 entry: ${entry}`);
  }
});

test('D7-2: backup output path matches the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of ['data/backups/config-2026-11-30-010000.json.gz', 'data/backups/full-2026-11-30-010000.json.gz']) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});

// D7-4 (§7, temp cleanup) — tmp/ + temp/ are runtime-only (never commit)।
const D7_4_ENTRIES = ['tmp/', 'temp/'];

test('D7-4: .gitignore contains the temp dirs', () => {
  const patterns = readGitignorePatterns();
  for (const entry of D7_4_ENTRIES) {
    assert.ok(patterns.includes(entry), `.gitignore is missing D7-4 entry: ${entry}`);
  }
});

test('D7-4: temp paths match the .gitignore patterns', () => {
  const patterns = readGitignorePatterns();
  for (const rel of ['tmp/old.jpg', 'temp/dl.bin']) {
    const matched = patterns.some((p) => patternMatches(p, rel));
    assert.ok(matched, `runtime path is NOT ignored by .gitignore: ${rel}`);
  }
});
