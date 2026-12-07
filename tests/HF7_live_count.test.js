'use strict';
/**
 * HF7 (Step 1 §1.4) — help live count.
 *   The menu showed a hardcoded "76+" (the sum of MENU_CATEGORIES
 *   entries). The live registry says otherwise — recomputed from the
 *   current tree by the inventory's own method (union + styles).
 *   REBASED onto the mega fold (5ba4bf7 + MEGAFOLD) — numbers re-derived
 *   from the live tree, not guessed:
 *     live files 301 (304 files − groupmanage/topmembers/viewOnceVault;
 *       .removebg IS live now — mega M3b adapter fixed its export;
 *       .trigger IS live now — mega added commands/trigger.js)
 *     + live builtins 77 (83 − .dcmd/.remind/.scrub/.tasks/.trigger/
 *       .removebg, all dead — .removebg's file is unresolvable) →
 *       union 356 + 18 textmaker styles = 374 canonical live triggers.
 *     Typed live = 374 + 46 live aliases = 420 (mega added .ff + .pani; Shotfix J added 21 commands + 2 aliases; Shotfix 13 added 6 M-unlocker commands, no new live aliases).
 *   GOOGLE-APIs re-derivation (307 files — +3: .ytinfo/.ytchannel/.book):
 *     live files 304 (307 files − same 3 dead) → union 359 + 18 = 377
 *     canonical live triggers; typed live = 377 + 46 = 423 (no new
 *     aliases — the 3 new commands have none).
 *   v7.5 U1 re-derivation (song.js বাদ — dead duplicate, zero call sites):
 *     live files 303 (306 files − same 3 dead) → union 358 + 18 = 376
 *     canonical live triggers; typed live = 376 + 46 = 422.
 *   v8.0 U10 re-derivation (`.apkgit` alias → `.apk`, live target):
 *     live files 303, union 358 + 18 = 376 canonical — unchanged;
 *     typed live = 376 + 47 = 423 (alias values +1).
 *   v8.0 U13 re-derivation (`.sgit` নতুন কমান্ড — GitHub সোর্স):
 *     live files 304 (307 files − same 3 dead) → union 359 + 18 = 377
 *     canonical live triggers; typed live = 377 + 47 = 424 (no new
 *     aliases — `.sg` ইতিমধ্যে `.play`-এর alias, তাই `.sgit`-এর কোনো
 *     সংক্ষিপ্ত alias নেই; `.source git` normalizer-ভ্যারিয়্যান্ট,
 *     গোনা হয় না — `.song`/`.mp3`-এর মতো)।
 *   v8.0 U13-amend (`.sg` → `.sgit`): `.sg` `.play` থেকে `.sgit`-এ
 *     সরানো হলো — alias-মোট 47 অপরিবর্তিত (play 3→2, sgit 0→1),
 *     তাই typed live 377 + 47 = 424 অটুট; canonical 377-ও অটুট
 *     (`.sgit` আগেই live ফাইল, `.play` আগেই live)।
 *   v8.0 U16 A4 re-derivation (`.xh`/`.xn`/`.xadd`/`.xdel`/`.xlist` —
 *     5 নতুন কমান্ড, কোনো alias নেই; registry-তে hidden, তাই list()
 *     301 অটুট, কিন্তু routable live সেটে 5টি যোগ হয়):
 *     live files 309 (312 files − same 3 dead) → union 364 + 18 = 382
 *     canonical live triggers; typed live = 382 + 47 = 429.
 *   v8.0 U17 OPCMD re-derivation (`.rewards` — 1 নতুন হাব-কমান্ড, কোনো
 *     alias নেই; registry-তে hidden, তাই list() 301, help-ফলব্যাক 301 ও
 *     মেনু-রো 344 অটুট; routable live সেটে 1টি যোগ হয়):
 *     live files 310 (313 files − same 3 dead) → union 365 + 18 = 383
 *     canonical live triggers; typed live = 383 + 47 = 430.
 *   AINCRAD APEX payload 94 re-derivation (১০ নতুন ফাইল: .topinvite,
 *     .myrank, .squad, .intro, .aincradlink, .aincradvideo, .aincradhelp,
 *     .aincradnews, .rules, .grules (stream 6) — কোনো alias নেই; .rules
 *     আগেই KNOWN_BUILTIN-এ ছিল বলে canonical ট্রিগার +9, ফাইল/live/
 *     registry +10; registry-তে ১০টিই non-hidden):
 *     live files 320 (323 files − same 3 dead) → union 374 + 18 = 392
 *     canonical live triggers; typed live = 392 + 47 = 439.
 *     মেনু-রো 350 = 80 static (+2 নতুন রো — APEX; আরও +2: stream 7-এর
 *     v5.0 22cp স্লট-ফিক্সে 'topinvite / myrank / squad / intro' ও
 *     'aincradlink / video / news / help' ভাগ হয়ে ৪ রো) + 270 dynamic
 *     (নতুন dynamic +5: .aincradvideo/.aincradnews/.aincradhelp/.rules/.grules; −3:
 *     .video/.news/.help এখন নতুন স্ট্যাটিক রো-র টোকেনে ঢাকা; স্লট-ভাগে
 *     টোকেন-সেট অপরিবর্তিত বলে dynamic 270 অটুট)।
 *   The 5 inline spellings (.s, .maintenance, .reboot, .clearleads,
 *   .mp3) are input VARIANTS of canonical commands (.sticker/.settings,
 *   .maint, .restart, .play, .leads) — not counted, same rule as the
 *   inventory's MULTI_WORD_NORMALIZERS. `.pani` is a 6th variant
 *   (mega deferred alias: `.pani <n>` ≡ `.shastho pani <n>`).
 *   `.song` is a 7th variant (v7.5 U1: song.js deleted — `.song` now
 *   routes to `.play` in main.js, same handler as `.mp3`).
 *   `.rmbg` alias is KEPT (a UI button sends it; its target removebg
 *   is now LIVE via the mega M3b adapter — follow-up patch no longer
 *   needed for the alias itself).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_SRC = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const HELP_SRC = fs.readFileSync(path.join(__dirname, '..', 'commands', 'help.js'), 'utf8');
const main = require('../main');
const help = require('../commands/help');

test('HF7/1: diagnostics — liveTriggers 392, typed 439, live files 320', () => {
    const d = main.getRouterDiagnostics();
    assert.equal(d.discoveredCommands, 323, 'files 323');
    assert.equal(d.liveFiles, 320, 'live files 320');
    assert.equal(d.liveTriggers, 392, `canonical live triggers 392 হওয়া উচিত, পাওয়া গেছে ${d.liveTriggers}`);
    assert.equal(d.liveTypedTriggers, 439, `typed live 439 হওয়া উচিত, পাওয়া গেছে ${d.liveTypedTriggers}`);
    assert.equal(main.getLiveTriggerCount(), 392);
    assert.equal(main.getLiveTypedTriggerCount(), 439);
});

test('HF7/2: live set — fixed/new commands in, dead files out', () => {
    const set = main.getLiveTriggerSet();
    for (const c of ['uptime', 'hangman', 'trivia', 'simage', 'setpp', 'groupinfo', 'neon', 'fire', 'metallic', 'ginfo', 'removebg', 'trigger', 'sgit', 'xh', 'xn', 'xadd', 'xdel', 'xlist', 'rewards', 'topinvite', 'myrank', 'squad', 'intro', 'aincradlink', 'aincradvideo', 'aincradhelp', 'aincradnews', 'grules']) {
        // NOTE: 'ginfo' is an ALIAS, not canonical — it must NOT be here.
        // 'removebg' IS live now (mega M3b adapter fixed its export);
        // 'trigger' IS live now (mega added commands/trigger.js).
        if (c === 'ginfo') {
            assert.ok(!set.has(c), 'ginfo alias — canonical সেটে থাকা যাবে না');
        } else {
            assert.ok(set.has(c), `live সেটে ${c} নেই`);
        }
    }
    for (const c of ['groupmanage', 'topmembers', 'viewOnceVault', 'st', 'status', 'dcmd', 'remind', 'scrub', 'tasks']) {
        assert.ok(!set.has(c), `মৃত ${c} live সেটে থাকা যাবে না`);
    }
});

test('HF7/3: help.js — getTotalCommandCount() returns the live 392', () => {
    assert.equal(typeof help.getTotalCommandCount, 'function');
    assert.equal(help.getTotalCommandCount(), 392, 'মেনু-সংখ্যা live 392 হতে হবে, 76+ নয়');
});

test('HF7/4: help.js — liveTriggers ব্যবহার করে, "+" নেই (source pin)', () => {
    assert.ok(HELP_SRC.includes('liveTriggers'), 'help.js liveTriggers পড়ে না');
    assert.ok(HELP_SRC.includes('getRouterDiagnostics'), 'help.js diagnostics ব্যবহার করে না');
    assert.ok(!HELP_SRC.includes('getTotalCommandCount()}+'), 'কোথাও "+" রয়ে গেছে');
    // S4-পিন: no-arg getRouterDiagnostics() / getMainDiagnosticsCached()
    // কল থাকা যাবে না; count sock পাস করে।
    assert.ok(!HELP_SRC.includes('getRouterDiagnostics()'), 'no-arg diagnostics কল রয়ে গেছে');
    assert.ok(!HELP_SRC.includes('getMainDiagnosticsCached()'), 'no-arg diagnostics কল রয়ে গেছে');
    const sites = (HELP_SRC.match(/getTotalCommandCount\(/g) || []).length;
    // Shotfix G removed the duplicate count (ENGINE row dropped `N Cmds`,
    // count now appears exactly once) — def + 2 sites = 3, not 4.
    // v5.0 integration: the full-index headerSubtitle now shows the
    // RENDERED row count (_allNumbered.length, 343), not the registry
    // count — so def + 1 site (home PLUGINS row) = 2, not 3.
    assert.ok(sites >= 2, `getTotalCommandCount( কল ${sites} বার (def + 1 site) হওয়া উচিত`);
});

test('HF7/5: registry completeness — every inline branch is known (or a variant)', () => {
    const branches = new Set();
    for (const m of MAIN_SRC.matchAll(/base === '(\.[a-z0-9_-]+)'/g)) branches.add(m[1].slice(1));
    const km = MAIN_SRC.match(/const KNOWN_BUILTIN_CMDS = Object\.freeze\(\[([\s\S]*?)\]\);/);
    const builtin = new Set((km[1].match(/'\.[^']+'/g) || []).map((s) => s.slice(1, -1).slice(1)));
    const files = new Set(fs.readdirSync(path.join(__dirname, '..', 'commands')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)));
    const known = new Set([...builtin, ...files]);
    const variants = new Set(['s', 'maintenance', 'reboot', 'clearleads', 'mp3', 'pani', 'song', 'apkgit']); // 'apkgit' = .apkgit→.apk git ইন্টারসেপ্ট (.pani-র মতো, নতুন কমান্ড নয় — U16)
    const missing = [...branches].filter((b) => !known.has(b) && !variants.has(b));
    assert.deepEqual(missing, [], `registry-তে নেই এমন inline branch: ${missing}`);
    // Dead aliases dropped (.v/.vc/.scb); .rmbg kept (UI button referrer).
    const am = MAIN_SRC.match(/const SHORT_CMD_ALIASES = Object\.freeze\(\{([\s\S]*?)\}\);/);
    assert.ok(am, 'SHORT_CMD_ALIASES পাওয়া যায়নি');
    for (const a of ["'.v':", "'.vc':", "'.scb':"]) {
        assert.ok(!am[1].includes(a), `মৃত alias ${a} এখনো আছে`);
    }
    assert.ok(am[1].includes("'.rmbg': '.removebg'"), '.rmbg alias থাকতে হবে (UI button)');
});

test('HF7/6: recount after refresh + hot-reload stays 392', () => {
    main.refreshAutoDiscovery();
    assert.equal(main.getLiveTriggerCount(), 392, 'refresh-এর পরেও 392');
    const r = main.hotReloadCommand('uptime');
    assert.equal(r.ok, true, 'uptime hot-reload ব্যর্থ: ' + JSON.stringify(r));
    assert.equal(main.getLiveTriggerCount(), 392, 'hot-reload-এর পরেও 392');
});
