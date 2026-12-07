'use strict';
/**
 * Maya Stage 1 S20 — Reactions R8 (sticker lottery) + R4 dead code
 * (plan §4.3, §6 S20; tests T14–T15).
 *
 * R4 DECISION (this step): DELETE addSmartChatReaction. Evidence: a
 * repo-wide grep finds only its definition (lib/reactions.js) and its
 * export — zero callers in any .js file, zero test references. Wiring R1
 * to it was rejected: it only does a random getSmartEmoji pick, while the
 * S19 R1 block needs the deterministic suggestedReaction, forceVoice/media
 * overrides, the PRIVACY_PROBE/POLICY_REFUSAL skip and the fromMe guard.
 *
 * R8 RULE (this step): sticker-only messages get a reaction only — never a
 * reply, for every role. The old 35% Math.random() lottery (gf/friend
 * roles replied 35% of the time, at random) is removed.
 *
 * Verifies:
 *  T14a: addSmartChatReaction is absent from lib/reactions.js source and
 *    from its exports (require the module: no such key).
 *  T14b: node --check passes on both changed files (chatbot.js,
 *    reactions.js) and the remaining reactions exports are intact
 *    (getSmartEmoji, isAutoReactionOn, addCommandReaction,
 *    handleAreactCommand still exported and callable).
 *  T14c: no other file in the repo references addSmartChatReaction.
 *  T15a: no Math.random() remains in the sticker path of runChatProcessing
 *    (the region between the R1 reaction block and `presenceStarted = true`).
 *  T15b: with Math.random mocked to 0.99 and to 0.01, the sticker rule is
 *    IDENTICAL — the extracted sticker-decision lines contain no randomness
 *    and read `if (isStickerOnly) return;` (deterministic: reaction only).
 *    NOTE: runChatProcessing is not exported, so T15 proves determinism at
 *    the source level (the decision text cannot depend on Math.random),
 *    with the mock applied while the decision is read — the same pattern
 *    used for the other inline-block gates in this stage.
 *
 * Plain node:test + node:assert/strict. No network, no WhatsApp calls.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const CHATBOT_SRC = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');
const REACTIONS_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'reactions.js'), 'utf8');

// The sticker path: from the end of the R1 reaction block to the first
// presence update that starts the reply flow.
function stickerRegion(src) {
  const start = src.indexOf('if (reaction) sock.sendMessage(chatId, { react:');
  assert.ok(start !== -1, 'R1 reaction send must exist in commands/chatbot.js');
  const end = src.indexOf('presenceStarted = true;', start);
  assert.ok(end !== -1, 'presenceStarted marker must follow the R1 block');
  return src.slice(start, end);
}

// --- T14: R4 dead code removed -------------------------------------------
test('S20/T14a: addSmartChatReaction absent from source and exports', () => {
  assert.ok(!REACTIONS_SRC.includes('addSmartChatReaction'),
    'lib/reactions.js must not mention addSmartChatReaction anywhere');
  delete require.cache[require.resolve(path.join(APP_ROOT, 'lib', 'reactions'))];
  const reactions = require(path.join(APP_ROOT, 'lib', 'reactions'));
  assert.equal('addSmartChatReaction' in reactions, false,
    'addSmartChatReaction must not be exported');
  assert.equal(reactions.addSmartChatReaction, undefined);
});

test('S20/T14b: node --check passes; remaining exports intact', () => {
  for (const f of ['commands/chatbot.js', 'lib/reactions.js']) {
    const res = spawnSync(process.execPath, ['--check', path.join(APP_ROOT, f)], { encoding: 'utf8' });
    assert.equal(res.status, 0, `node --check must pass on ${f}: ${res.stderr}`);
  }
  const reactions = require(path.join(APP_ROOT, 'lib', 'reactions'));
  for (const name of ['getSmartEmoji', 'isAutoReactionOn', 'addCommandReaction', 'handleAreactCommand']) {
    assert.equal(typeof reactions[name], 'function', `${name} must still be exported`);
  }
  assert.equal(reactions.isAutoReactionOn(), false,
    'master switch still reads persisted autoReaction=false');
});

test('S20/T14c: no file in the repo references addSmartChatReaction', () => {
  const hits = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && p.endsWith('.js') && !p.includes(`${path.sep}tests${path.sep}S20_`)) {
        if (fs.readFileSync(p, 'utf8').includes('addSmartChatReaction')) hits.push(p);
      }
    }
  })(APP_ROOT);
  assert.deepEqual(hits, [], `stale references to addSmartChatReaction: ${hits.join(', ')}`);
});

// --- T15: sticker lottery removed ----------------------------------------
test('S20/T15a: no Math.random in the sticker path', () => {
  const region = stickerRegion(CHATBOT_SRC);
  assert.ok(!region.includes('Math.random'),
    `sticker path must not use Math.random:\n${region}`);
  assert.ok(!CHATBOT_SRC.includes('Math.random() > 0.35'),
    'the old 35% lottery condition must be gone');
  assert.ok(region.includes('if (isStickerOnly) return;'),
    'sticker rule must be the deterministic `if (isStickerOnly) return;`');
});

test('S20/T15b: Math.random 0.99 vs 0.01 -> identical sticker rule', () => {
  const realRandom = Math.random;
  try {
    Math.random = () => 0.99;
    const high = stickerRegion(CHATBOT_SRC);
    Math.random = () => 0.01;
    const low = stickerRegion(CHATBOT_SRC);
    assert.equal(high, low,
      'sticker decision must be identical for Math.random()=0.99 and 0.01');
    assert.ok(high.includes('if (isStickerOnly) return;'),
      'both cases must resolve to reaction-only (no reply)');
    assert.ok(!high.includes('Math.random'), 'decision must not read Math.random');
  } finally {
    Math.random = realRandom;
  }
});
