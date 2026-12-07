'use strict';
/**
 * Maya Stage 1 S0 — sequential test runner (D-5: local `npm test` runner,
 * because maya-ci.yml cannot be edited until Prime fixes the GitHub App
 * workflows permission).
 *
 * Runs every `*.test.js` in tests/ (excluding itself) with `node <file>`,
 * one at a time, in filename order. Prints PASS/FAIL per file, a summary,
 * and exits 1 if any file fails (0 if all pass, or if no tests exist yet).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TESTS_DIR = __dirname;

function main() {
  const files = fs
    .readdirSync(TESTS_DIR)
    .filter((f) => f.endsWith('.test.js'))
    .sort()
    .map((f) => path.join(TESTS_DIR, f));

  if (files.length === 0) {
    console.log('No tests yet — nothing to run.');
    return 0;
  }

  let passed = 0;
  let failed = 0;
  const failedFiles = [];

  for (const file of files) {
    const name = path.basename(file);
    const res = spawnSync(process.execPath, [file], { stdio: 'inherit' });
    if (res.status === 0) {
      console.log(`PASS ${name}`);
      passed++;
    } else {
      console.log(`FAIL ${name} (exit ${res.status === null ? 'signal' : res.status})`);
      failed++;
      failedFiles.push(name);
    }
  }

  console.log(`\nTest runner summary: ${passed} passed | ${failed} failed | ${files.length} file(s)`);
  if (failedFiles.length > 0) {
    console.log(`Failed: ${failedFiles.join(', ')}`);
  }
  return failed > 0 ? 1 : 0;
}

process.exitCode = main();
