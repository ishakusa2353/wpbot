'use strict';
/**
 * HF6 (Step 1 §1.4) — `.uptime` + unknown-input fallback.
 *   Phase C live finding: `.uptime` → NO REPLY, twice — no typo
 *   suggestion, no error, just silence. Root cause: `.uptime` was not a
 *   command, and findClosestCommand('.uptime') → "" (nearest dist 3+),
 *   so the router's typo block hit a bare `return;` — the ONLY
 *   unknown-input path that answers nothing.
 *   Fix: (1) real `commands/uptime.js`; (2) the typo block now answers
 *   EVERY unknown input — a suggestion when one exists, otherwise a
 *   short "no such command, see .menu" reply (same owner/DM gate + 8s
 *   cooldown as the suggestion path).
 *   Historical pins (pre-fix behaviour, now superseded): `.ginfo` →
 *   `.gif` was the suggestion BEFORE HF4 made `.ginfo` a real alias —
 *   the runtime pin is now normalizeIncomingCommand('.ginfo') → base
 *   '.groupinfo' (U1/2). `.speed` → `.sleep` / `.info` → `.inbox`
 *   were correct suggestions live (Phase C) and are pinned here (U1/3).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const main = require('../main');
const uptime = require('../commands/uptime');
const buttonEngine = require('../lib/buttonEngine');

const CHAT = '8801869332798@s.whatsapp.net';

test('U1/1: .uptime — আসল কমান্ড: uptime + ঢাকার সময় কার্ড', async () => {
    assert.equal(typeof uptime, 'function', 'uptime plain-function এক্সপোর্ট নয়');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'commands', 'uptime.js')));
    const captured = [];
    const sock = {
        sendMessage: async (_chatId, payload) => {
            captured.push(payload);
            return { key: { id: 'x' } };
        }
    };
    await uptime(sock, CHAT, { key: { remoteJid: CHAT, id: 'm1' } });
    assert.equal(captured.length, 1, '.uptime-এর উত্তর আসতে হবে (নীরবতা নয়)');
    assert.ok(captured[0].text.includes('মায়া আপটাইম'), 'শিরোনাম: ' + captured[0].text);
    assert.match(captured[0].text, /চলছে: .*সেকেন্ড/, 'uptime মান আছে: ' + captured[0].text);
    assert.ok(captured[0].text.includes('সময়: '), 'ঢাকার সময় আছে');
});

test('U1/2: formatUptime পুনঃব্যবহার — 90061s → 1d 1h 1m 1s', () => {
    assert.equal(buttonEngine.formatUptime(90061), '1d 1h 1m 1s');
    assert.equal(buttonEngine.formatUptime(45), '45s');
    assert.equal(buttonEngine.formatUptime(0), '0s');
});

test('U1/3: normalizeIncomingCommand — .ginfo/.uptime/.emix রানটাইম রুট', () => {
    assert.equal(main.normalizeIncomingCommand('.ginfo').base, '.groupinfo', '.ginfo alias-এ ম্যাপ হতে হবে (.gif সাজেশন নয়)');
    assert.equal(main.normalizeIncomingCommand('.uptime').base, '.uptime');
    const emix = main.normalizeIncomingCommand('.emix 😀😃');
    assert.equal(emix.base, '.emojimix');
    assert.equal(emix.args, '😀😃', 'alias-এ args অটুট থাকে');
});

test('U1/4: findClosestCommand — Phase C-র সাজেশন-আচরণ পিন করা', () => {
    // Phase C live-তে যাচাই করা: .speed → .sleep, .info → .inbox
    assert.equal(main.findClosestCommand('.speed'), '.sleep');
    assert.equal(main.findClosestCommand('.info'), '.inbox');
    // কোনো কাছাকাছি কমান্ড নেই — এটাই সেই "" কেস, যেখানে আগে নীরবতা হতো
    assert.equal(main.findClosestCommand('.xyzabc'), '');
    // আসল কমান্ডে suggestion লাগে না (exact match → "")
    assert.equal(main.findClosestCommand('.uptime'), '');
    assert.equal(main.findClosestCommand('.ping'), '');
});

test('U1/5: fallback — suggestion না থাকলেও উত্তর (source pin)', () => {
    // টাইপো-ব্লকে suggestion-পথের পাশে else-ফলব্যাক আছে, একই 8s cooldown-সহ।
    assert.ok(
        MAIN_SRC.includes('নামে কোনো কমান্ড নেই। সব কমান্ড দেখতে'),
        'fallback-টেক্সট নেই'
    );
    const suggestionIdx = MAIN_SRC.indexOf('const suggestion = findClosestCommand(base);');
    const fallbackIdx = MAIN_SRC.indexOf('নামে কোনো কমান্ড নেই। সব কমান্ড দেখতে');
    assert.ok(suggestionIdx !== -1 && fallbackIdx !== -1, 'দুটো শাখাই থাকতে হবে');
    assert.ok(fallbackIdx > suggestionIdx, 'fallback suggestion-শাখার পরেই থাকতে হবে');
    const sets = (MAIN_SRC.match(/typoSuggestCooldown\.set\(chatId, nowTs\)/g) || []).length;
    assert.equal(sets, 2, `cooldown-set ২ বার হওয়া উচিত (suggestion + fallback), পাওয়া গেছে ${sets}`);
});

test('U1/6: commands/ 323 ফাইল (v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession + 21 Nobita + 6 M unlocker (Shotfix 13); Google APIs: +3 = 307 − 1 = 306; v8.0 U13: .sgit +1 = 307; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323; HF6 .uptime দুই পক্ষেই)', () => {
    const files = fs.readdirSync(path.join(__dirname, '..', 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ ফাইল 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    assert.ok(files.includes('uptime.js'), 'uptime.js নেই');
});
