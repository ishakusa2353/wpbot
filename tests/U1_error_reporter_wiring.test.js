'use strict';
/**
 * Maya U1-5 — main.js wiring (source-level ONLY — main.js require করলে
 * বট বুট হয়, তাই কখনো require নয়; শুধু সোর্স-টেক্সট পড়ে যাচাই)।
 *
 * যাচাই (three-upgrades-plan.md §2.2 W4/W5/W6/W11 + §2.4):
 *  (1) W11: top-level safeRequire reporter + setSockGetter + setSenders
 *      (sendCard/sendText), টার্গেট settings-রুট-JID, session-relative
 *      getOwnerJid() নয়; senders-এ report(/execMod( নেই (R1)।
 *  (2) W4: execMod catch-এ fire-and-forget report({type:'command',...})
 *      — await নয়।
 *  (3) W6-plugin: auto-disable সাইটে report() নেই (U1-3 listener-ই
 *      কভার করে — ইচ্ছাকৃত SKIP, ডুপ্লিকেট নয়)।
 *  (4) W6-diagnostics: getRouterDiagnostics-এ pluginFailures.lastError
 *      maskText/[REDACTED]-এ ঢাকা (F6), report() নেই (R5)।
 *  (5) Negative: main.js-এ report(-কল একমাত্র execMod catch-এই;
 *      401/515-পথে কোনো report( নেই; wiring-এ Mahiru/getVerifiedQuote নেই।
 *
 * Run: node tests/U1_error_reporter_wiring.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

/** `//` কমেন্ট বাদ দিয়ে কোড-অংশ (কমেন্টে থাকা report( গোনা হবে না)। */
function stripLineComments(src) {
    return src.split('\n').map((line) => {
        const idx = line.indexOf('//');
        return idx >= 0 ? line.slice(0, idx) : line;
    }).join('\n');
}

/** সোর্সের [startMarker, endMarker) অংশ; না পেলে fail। */
function region(src, startMarker, endMarker, label) {
    const s = src.indexOf(startMarker);
    assert.ok(s >= 0, label + ': শুরু-মার্কার পাওয়া যায়নি: ' + startMarker);
    const e = endMarker ? src.indexOf(endMarker, s + startMarker.length) : src.length;
    assert.ok(e > s, label + ': শেষ-মার্কার পাওয়া যায়নি: ' + endMarker);
    return src.slice(s, e);
}

test('(W11) top-level: safeRequire reporter + setSockGetter + setSenders; টার্গেট রুট-JID', () => {
    const w11 = region(MAIN, '// U1-5 (W11)', 'STAGE 1 S4 (T-1', 'W11');
    assert.ok(w11.includes("safeRequire('./lib/mayaErrorReporter'"), 'reporter safeRequire নেই');
    assert.ok(w11.includes('setSockGetter('), 'setSockGetter নেই');
    assert.ok(w11.includes('setSenders({'), 'setSenders নেই');
    assert.ok(w11.includes('sendCard:'), 'sendCard sender নেই');
    assert.ok(w11.includes('sendText:'), 'sendText sender নেই');
    assert.ok(w11.includes('_mayaReporterSock'), 'সর্বশেষ-sock ট্র্যাকার নেই');
    assert.ok(w11.includes('IMMUTABLE_ROOT_OWNER'), 'টার্গেট settings-রুট থেকে নয়');
    assert.ok(w11.includes('@s.whatsapp.net'), 'রুট-JID গঠন নেই');
    // R4: session-relative getOwnerJid(sock) টার্গেট-নির্ণয়ে নিষিদ্ধ
    // (কমেন্টে উল্লেখ থাকতে পারে — কোড-অংশেই যাচাই)।
    const code = stripLineComments(w11);
    assert.ok(!code.includes('getOwnerJid('), 'W11-এ getOwnerJid() ব্যবহার করা চলবে না (R4)');
    // কার্ড-পথ: sendInteractiveCard → safeSend ফলব্যাক (প্ল্যানের delivery-ক্রম)।
    assert.ok(w11.includes('sendInteractiveCard'), 'sendCard-এ sendInteractiveCard নেই');
    assert.ok(w11.includes('safeSend(s, target'), 'safeSend ফলব্যাক নেই');
    // বাটন সর্বোচ্চ 2টি (.dash + .heal logs)।
    assert.ok(w11.includes("id: '.dash'"), '.dash বাটন নেই');
    assert.ok(w11.includes("id: '.heal logs'"), '.heal logs বাটন নেই');
    // wiring-এ Mahiru / synthetic-quote নেই।
    assert.ok(!w11.includes('Mahiru'), 'W11-এ Mahiru থাকা চলবে না');
    assert.ok(!w11.includes('getVerifiedQuote'), 'W11-এ getVerifiedQuote থাকা চলবে না');
    // R1: senders-এর কোডে report(/execMod( নেই (কমেন্ট বাদ দিয়ে)।
    assert.ok(!/report(?:\?\.)?\(/.test(code), 'sender-কোডে report( থাকা চলবে না (R1 send-loop)');
    assert.ok(!code.includes('execMod'), 'sender-কোডে execMod থাকা চলবে না (R1 send-loop)');
});

test('(W11) handleMessages-এ সর্বশেষ sock ট্র্যাক করা হয়', () => {
    const hm = region(MAIN, 'async function handleMessages(sock, chatUpdate)', 'async function handleGroupParticipantUpdate', 'handleMessages');
    assert.ok(hm.includes('_mayaReporterSock = sock'), 'handleMessages-এ sock ট্র্যাক নেই');
});

test('(W4) execMod catch-এ fire-and-forget report({type: command}) — await নয়', () => {
    const exec = region(MAIN, 'async function execMod(', 'handleUniversalDownload', 'execMod');
    assert.ok(exec.includes('[CMD-ERR]'), 'execMod catch-চিহ্ন নেই');
    assert.ok(exec.includes('mayaErrorReporterMod?.report?.({'), 'execMod catch-এ reporter-report নেই');
    assert.ok(exec.includes("type: 'command'"), "report type 'command' নেই");
    assert.ok(exec.includes("function: 'execMod'"), "report function 'execMod' নেই");
    assert.ok(exec.includes("file: 'commands/'"), 'report file commands/<mod>.js প্যাটার্নে নেই');
    assert.ok(exec.includes('_rep.catch(() => {})'), 'fire-and-forget .catch গার্ড নেই');
    assert.ok(!exec.includes('await mayaErrorReporterMod'), 'report await করা চলবে না (ইউজার-উত্তর দেরি হবে)');
    assert.ok(!exec.includes('await _rep'), 'report await করা চলবে না');
});

test('(W6-plugin) auto-disable সাইটে report() নেই — U1-3 listener-ই কভার করে (SKIP)', () => {
    const site = region(MAIN, 'loadedPlugins.delete(pluginName)', "const bareCmd = base.slice(1);", 'plugin-site');
    assert.ok(site.includes('U1-5 (W6)'), 'W6 SKIP-মন্তব্য নেই');
    assert.ok(site.includes('onBoundaryFailure'), 'SKIP-কারণে listener-উল্লেখ নেই');
    const code = stripLineComments(site);
    assert.ok(!code.includes('report('), 'auto-disable সাইটে report( থাকা চলবে না (ডুপ্লিকেট, R3)');
});

test('(W6-diagnostics) getRouterDiagnostics-এ pluginFailures.lastError মাস্ক করা (F6), report() নেই', () => {
    const diag = region(MAIN, 'function getRouterDiagnostics(', 'module.exports = {', 'diagnostics');
    assert.ok(diag.includes('getFailureLedger'), 'diagnostics-এ failure-ledger পড়া নেই');
    assert.ok(diag.includes('maskText'), 'diagnostics-এ maskText নেই (F6 খোলা)');
    assert.ok(diag.includes("typeof _maskFn === 'function'"), 'মাস্কার-অনুপস্থিতিতে পুরোনো আচরণ বহালের গার্ড নেই (A4-চুক্তি)');
    assert.ok(diag.includes('[REDACTED]'), 'খালি-মাস্ক ফলব্যাক নেই');
    assert.ok(diag.includes('lastError'), 'lastError মাস্ক-সাইট নেই');
    const code = stripLineComments(diag);
    assert.ok(!code.includes('report('), 'diagnostics-এ report( থাকা চলবে না (R5 report-storm)');
});

test('(negative) main.js-এ report(-কল একমাত্র execMod catch-এই; 401/515-পথে report( নেই', () => {
    const code = stripLineComments(MAIN);
    // 'report(' বা 'report?.(' — দুটো রূপই গোনা হয়।
    const re = /report(?:\?\.)?\(/g;
    const hits = [];
    let m;
    while ((m = re.exec(code)) !== null) hits.push(m.index);
    // প্রত্যাশা: ঠিক 1টি — execMod-এর mayaErrorReporterMod?.report?.({ ।
    // (setSockGetter/setSenders/maskText-এ 'report' শব্দ আছে, 'report(' নেই।)
    assert.equal(hits.length, 1, 'report( ঠিক 1 বার থাকবে, পাওয়া গেছে ' + hits.length);
    const execStart = code.indexOf('async function execMod(');
    const execEnd = code.indexOf('handleUniversalDownload', execStart);
    assert.ok(hits[0] > execStart && hits[0] < execEnd, 'একমাত্র report( execMod-এর ভেতরে নয়');

    // 401/515-পথ: main.js-এ 401/515-এর কোনো শাখা নেই — থাকলে তার 10
    // লাইনের ভেতরে report( থাকা চলবে না (NEVER-তালিকা)।
    const lines = code.split('\n');
    lines.forEach((line, i) => {
        if (/\b401\b|\b515\b/.test(line)) {
            const near = lines.slice(Math.max(0, i - 10), i + 11).join('\n');
            assert.ok(!/report(?:\?\.)?\(/.test(near), '401/515-পথের কাছে report( আছে (লাইন ' + (i + 1) + ')');
        }
    });
});

test('(negative) wiring-এ কোনো hardcoded সিক্রেট/নম্বর নেই', () => {
    const w11 = region(MAIN, '// U1-5 (W11)', 'STAGE 1 S4 (T-1', 'W11');
    assert.ok(!/sk-[A-Za-z0-9]{10,}/.test(w11), 'wiring-এ sk- সিক্রেট-প্যাটার্ন আছে');
    assert.ok(!/ghp_[A-Za-z0-9]{10,}/.test(w11), 'wiring-এ GitHub টোকেন-প্যাটার্ন আছে');
    assert.ok(!/AIza[A-Za-z0-9_-]{10,}/.test(w11), 'wiring-এ Google key-প্যাটার্ন আছে');
    assert.ok(!/\+?8801[3-9]\d{8}/.test(w11), 'wiring-এ hardcoded BD নম্বর আছে');
});

// ---------------------------------------------------------------------------
// U1-6 — index.js + lib/sessionManager.js wiring (source-level ONLY —
// index.js / sessionManager.js require করলে বট বুট/কানেক্ট হয়, তাই
// কখনো require নয়; শুধু সোর্স-টেক্সট পড়ে যাচাই)।
//
// যাচাই (three-upgrades-plan.md §2.2 W1/W2/W7 + §2.5 R1/R2/R3):
//  (1) W1: index.js top-level safeRequireOpt reporter + setSockGetter
//      (() => activeSock) + setSenders (sendCard/sendText), টার্গেট
//      settings-রুট-JID, session-relative getOwnerJid() নয়; senders-এ
//      report(/execMod( নেই (R1)।
//  (2) W2: uncaughtException/unhandledRejection হ্যান্ডলারে fire-and-
//      forget report({type:'crash',...}) — BENIGN-ফিল্টার + 401-guard
//      অক্ষত; await নয়।
//  (3) W3: connection-error রিপোর্ট — index.js 500-badSession (restore
//      ব্যর্থ হলেই) + sessionManager SUB-ERR catch; 401/440/515/
//      reconnect-পথে report( নেই (NEVER-তালিকা)।
//  (4) W7: sessionManager 440-halt + max-retries pause শাখায়
//      report({type:'session',...}); sessionLabel শেষ 4 অঙ্কই শুধু
//      (slice(-4) + '••••••', পুরো নম্বর কখনো নয়)।
//  (5) Flush (b): flushQueue() — index.js sendMissedDigestOnReconnect-এ
//      + sessionManager 'open'-শাখায়; flushQueue() নিজে report() ডাকে
//      না (lib/mayaErrorReporter.js-এ যাচাই — recursion নেই)।
// ---------------------------------------------------------------------------

const INDEX = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const SESSION_MANAGER = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
const REPORTER = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaErrorReporter.js'), 'utf8');
const HEALER = fs.readFileSync(path.join(__dirname, '..', 'lib', 'selfHealer.js'), 'utf8');

/** সোর্সে report(-কলের সংখ্যা (লাইন-কমেন্ট + ব্লক-কমেন্ট বাদ দিয়ে) — দুই রূপই গোনা হয়। */
function countReportCalls(src) {
    const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const code = stripLineComments(noBlock);
    const hits = code.match(/report(?:\?\.)?\(/g);
    return hits ? hits.length : 0;
}

test('(U1-6 W1) index.js top-level: safeRequireOpt reporter + setSockGetter + setSenders; টার্গেট রুট-JID', () => {
    const w1 = region(INDEX, '// U1-6 (W1)', 'function getLiveAIKeyCounts', 'W1');
    assert.ok(w1.includes("safeRequireOpt('./lib/mayaErrorReporter'"), 'reporter safeRequireOpt নেই');
    assert.ok(w1.includes('setSockGetter('), 'setSockGetter নেই');
    assert.ok(w1.includes('() => activeSock'), 'sock-getter activeSock পড়ে না');
    assert.ok(w1.includes('setSenders({'), 'setSenders নেই');
    assert.ok(w1.includes('sendCard:'), 'sendCard sender নেই');
    assert.ok(w1.includes('sendText:'), 'sendText sender নেই');
    assert.ok(w1.includes('ROOT_OWNER_NUM'), 'টার্গেট settings-রুট থেকে নয়');
    assert.ok(w1.includes('@s.whatsapp.net'), 'রুট-JID গঠন নেই');
    assert.ok(w1.includes('sendInteractiveCard'), 'sendCard-এ sendInteractiveCard নেই');
    assert.ok(w1.includes('safeSend(s, target'), 'safeSend ফলব্যাক নেই');
    assert.ok(w1.includes("id: '.dash'"), '.dash বাটন নেই');
    assert.ok(w1.includes("id: '.heal logs'"), '.heal logs বাটন নেই');
    const code = stripLineComments(w1);
    assert.ok(!code.includes('getOwnerJid('), 'W1-এ getOwnerJid() ব্যবহার করা চলবে না (R4)');
    assert.ok(!/report(?:\?\.)?\(/.test(code), 'sender-কোডে report( থাকা চলবে না (R1 send-loop)');
    assert.ok(!code.includes('execMod'), 'sender-কোডে execMod থাকা চলবে না (R1 send-loop)');
    assert.ok(!w1.includes('Mahiru'), 'W1-এ Mahiru থাকা চলবে না');
    assert.ok(!w1.includes('getVerifiedQuote'), 'W1-এ getVerifiedQuote থাকা চলবে না');
    assert.ok(!/\+?8801[3-9]\d{8}/.test(w1), 'W1-এ hardcoded BD নম্বর আছে');
});

test('(U1-6 W2) crash-হ্যান্ডলারে fire-and-forget report({type: crash}) — BENIGN + 401-guard অক্ষত', () => {
    const crash = region(INDEX, "process.on('unhandledRejection'", '// HOTFIX: these handlers intentionally NEVER call process.exit', 'crash-handlers');
    assert.ok(crash.includes('BENIGN_ERROR_RE'), 'BENIGN-ফিল্টার নেই');
    assert.ok(crash.includes("process.on('unhandledRejection'"), 'unhandledRejection হ্যান্ডলার নেই');
    assert.ok(crash.includes("process.on('uncaughtException'"), 'uncaughtException হ্যান্ডলার নেই');
    assert.ok(crash.includes('401'), '401-guard নেই (NEVER-তালিকা)');
    assert.ok(crash.includes('logged ?out'), 'logout-guard নেই (NEVER-তালিকা)');
    const n = (crash.match(/mayaErrorReporterMod\?\.report\?\.\(\{/g) || []).length;
    assert.equal(n, 2, 'দুটো হ্যান্ডলারেই report( থাকবে, পাওয়া গেছে ' + n);
    assert.ok(crash.includes("type: 'crash'"), "report type 'crash' নেই");
    assert.ok(crash.includes("function: 'unhandledRejection'"), "unhandledRejection function-নাম নেই");
    assert.ok(crash.includes("function: 'uncaughtException'"), "uncaughtException function-নাম নেই");
    assert.ok(crash.includes("sessionLabel: 'primary'"), "sessionLabel 'primary' নেই");
    assert.ok(crash.includes('_p.catch(() => {})'), 'fire-and-forget .catch গার্ড নেই');
    assert.ok(!crash.includes('await mayaErrorReporterMod'), 'report await করা চলবে না');
});

test('(U1-6 W3-index) 500-badSession restore-ব্যর্থতায় report({type: connection}) — শুধু সেখানেই', () => {
    const bad = region(INDEX, 'if (isBadSession) {', 'if (isReplaced) {', 'badSession');
    assert.ok(bad.includes('tryRestoreCredsFromBackup'), 'restore-চেষ্টা নেই');
    assert.ok(bad.includes('if (!restored)'), 'শুধু restore-ব্যর্থতায় রিপোর্টের গার্ড নেই');
    assert.ok(bad.includes('mayaErrorReporterMod?.report?.({'), 'badSession-শাখায় report( নেই');
    assert.ok(bad.includes("type: 'connection'"), "report type 'connection' নেই");
    assert.ok(bad.includes('500 badSession'), 'রিপোর্ট-বার্তায় 500 badSession নেই');
    assert.ok(bad.includes('_p.catch(() => {})'), 'fire-and-forget .catch গার্ড নেই');
});

test('(U1-6 W3-sm) sessionManager SUB-ERR catch-এ report({type: connection})', () => {
    const sub = region(SESSION_MANAGER, "logSub('SUB-ERR', `+${cleanPhone} conn:", 'return { ok: true, phone: cleanPhone };', 'SUB-ERR');
    assert.ok(sub.includes('_fireReporterReport({'), 'SUB-ERR catch-এ reporter-কল নেই');
    assert.ok(sub.includes("type: 'connection'"), "report type 'connection' নেই");
    assert.ok(sub.includes("function: 'connection.update'"), "function 'connection.update' নেই");
    assert.ok(sub.includes('_maskedSessionLabel(cleanPhone)'), 'sessionLabel last-4-হেল্পার ব্যবহার হয়নি');
});

test('(U1-6 W7) 440-halt + max-retries pause শাখায় report({type: session}); sessionLabel শেষ 4 অঙ্কই', () => {
    const halt = region(SESSION_MANAGER, "if (policy.action === 'halt-notify' && policy.haltKind === 'conflict') {", "if (policy.action === 'halt-notify' && policy.haltKind === 'max-retries') {", '440-halt');
    assert.ok(halt.includes("pauseSubSessionRecord('conflict-halt')"), '440-halt pause নেই');
    assert.ok(halt.includes('_fireReporterReport({'), '440-halt-এ reporter-কল নেই');
    assert.ok(halt.includes("type: 'session'"), "440-halt report type 'session' নেই");
    assert.ok(halt.includes('440 কনফ্লিক্ট'), '440-বার্তা নেই');
    const ret = region(SESSION_MANAGER, "if (policy.action === 'halt-notify' && policy.haltKind === 'max-retries') {", '// Fix 3.7 — jitter the final wait', 'max-retries');
    assert.ok(ret.includes("pauseSubSessionRecord('max-retries'"), 'max-retries pause নেই');
    assert.ok(ret.includes('_fireReporterReport({'), 'max-retries-এ reporter-কল নেই');
    assert.ok(ret.includes("type: 'session'"), "max-retries report type 'session' নেই");
    assert.ok(ret.includes('max-retries'), 'max-retries বার্তা নেই');
    // sessionLabel: শেষ 4 অঙ্কই — হেল্পার slice(-4) + '••••••' ব্যবহার করে,
    // পুরো cleanPhone কখনো sessionLabel-এ যায় না।
    const helper = region(SESSION_MANAGER, 'function _maskedSessionLabel', 'function _fireReporterReport', 'label-helper');
    assert.ok(helper.includes('.slice(-4)'), 'last-4 slice(-4) নেই');
    assert.ok(helper.includes("'••••••'"), 'মাস্ক-চিহ্ন •••••• নেই');
    for (const site of [halt, ret]) {
        assert.ok(!/sessionLabel:\s*cleanPhone/.test(site), 'sessionLabel-এ পুরো নম্বর দেওয়া চলবে না');
        assert.ok(!/sessionLabel:\s*`[^`]*\$\{cleanPhone\}/.test(site), 'sessionLabel-এ পুরো নম্বর দেওয়া চলবে না');
    }
});

test('(U1-6 flush-b) flushQueue() — index.js reconnect-হুকে + sessionManager open-শাখায়', () => {
    const digest = region(INDEX, 'async function sendMissedDigestOnReconnect(sock)', 'async function startPrimeMonirBot()', 'digest-hook');
    assert.ok(digest.includes('mayaErrorReporterMod?.flushQueue?.()'), 'reconnect-হুকে flushQueue() নেই');
    assert.ok(digest.includes('_f.catch(() => {})'), 'flush fire-and-forget .catch গার্ড নেই');
    const open = region(SESSION_MANAGER, "if (connection === 'open') {", 'const { s: ns, target } = getNotifyTarget();', 'sub-open');
    assert.ok(open.includes('_flushReporterQueue()'), "'open'-শাখায় flush-কল নেই");
    // flushQueue() নিজে report() ডাকে না (recursion নেই, R1)।
    const flushFn = region(REPORTER, 'async function flushQueue(', 'getReporterStats()', 'flushQueue');
    assert.ok(flushFn.includes('_senders.sendCard'), 'flush sendCard-পথে পাঠায় না');
    assert.ok(flushFn.includes('_senders.sendText'), 'flush sendText-ফলব্যাক নেই');
    assert.ok(flushFn.includes('cfg.burstMax'), 'flush burst-cap মানে না');
    assert.ok(flushFn.includes('cfg.maxReportsPerHour'), 'flush hourly-cap মানে না');
    const flushCode = stripLineComments(flushFn);
    assert.ok(!/report(?:\?\.)?\(/.test(flushCode), 'flushQueue()-এ report( থাকা চলবে না (recursion, R1)');
    // reporter-এ flushQueue export আছে।
    assert.ok(REPORTER.includes('flushQueue,'), 'flushQueue export নেই');
});

test('(U1-6 negative) index.js-এ report( ঠিক 10টি (2 crash + 1 connection + B4 440-halt + B4 405-halt + B4 pairing-expiry + B6 starting-stuck + B7 pairing-cap + B8 cap-change + D1-2 env-root alert); 401/reconnect-পথে নেই', () => {
    // B6 (Phase B, approved): _checkPrimaryStartingStuck-এ 1টি report(
    // (type session, STARTING-stuck notice — Q10 notice path)।
    // B7 (Phase B, approved): primary pairing-cap denial-এ 1টি report(
    // (type pairing, cap notice — Q10 notice path)।
    // B8 (Phase B, approved): message-capping.update listener-এ 1টি report(
    // (type session, CAPPED-change notice — Q10 notice path, once per episode)।
    // D1-2 (Final Directive §1, Q3-modified approved): primary open-এ 1টি
    // report( (type session, ভুল .env রুট-গার্ড অ্যালার্ট — one-shot)।
    assert.equal(countReportCalls(INDEX), 10, 'index.js-এ report( ঠিক 10 বার থাকবে');
    const b6 = region(INDEX, 'function _checkPrimaryStartingStuck()', 'function scheduleReconnect', 'primary-b6');
    assert.equal((stripLineComments(b6).match(/report(?:\?\.)?\(/g) || []).length, 1, 'B6 helper-এ ঠিক 1টি report( থাকবে');
    assert.ok(b6.includes("type: 'session'"), 'B6 রিপোর্ট type session নয়');
    assert.ok(b6.includes('STARTING-এ আটকে'), 'B6 রিপোর্টে stuck-বার্তা নেই');
    const b7 = region(INDEX, '// B7 — pairing gate: code requests only while', 'await delay(Number(settings.pairing?.codeRequestDelayMs) || 2200);', 'primary-b7');
    assert.equal((stripLineComments(b7).match(/report(?:\?\.)?\(/g) || []).length, 1, 'B7 pairing-site-এ ঠিক 1টি report( (cap notice) থাকবে');
    assert.ok(b7.includes("type: 'pairing'"), 'B7 রিপোর্ট type pairing নয়');
    assert.ok(b7.includes('সীমা (10)'), 'B7 রিপোর্টে cap-বার্তা নেই');
    const b8 = region(INDEX, "'message-capping.update'", '// D1-2 (§1, Q3-modified)', 'primary-b8');
    assert.equal((stripLineComments(b8).match(/report(?:\?\.)?\(/g) || []).length, 1, 'B8 cap-listener-এ ঠিক 1টি report( থাকবে');
    assert.ok(b8.includes("type: 'session'"), 'B8 রিপোর্ট type session নয়');
    assert.ok(b8.includes('CAPPED'), 'B8 রিপোর্টে CAPPED-বার্তা নেই');
    const d12 = region(INDEX, '// D1-2 (§1, Q3-modified) — ভুল .env ROOT_SUPER_OWNER', 'const sessionOwnerPhone = normalizePhoneSafe', 'primary-d12');
    assert.equal((stripLineComments(d12).match(/report(?:\?\.)?\(/g) || []).length, 1, 'D1-2 env-root অ্যালার্ট-এ ঠিক 1টি report( থাকবে');
    assert.ok(d12.includes("type: 'session'"), 'D1-2 রিপোর্ট type session নয়');
    assert.ok(d12.includes('takeEnvRootAlert'), 'D1-2 রিপোর্টে takeEnvRootAlert নেই');
    const purge401 = region(INDEX, "if (policy.action === 'purge-401') {", 'if (isBadSession) {', 'primary-401');
    assert.ok(!/report(?:\?\.)?\(/.test(stripLineComments(purge401)), 'প্রাইমারি 401-purge-পথে report( আছে (NEVER)');
    // B4 (Phase B, approved): 440-halt-এ U1 রিপোর্ট আছে (DM-ব্যর্থতার
    // backup) — পুরোনো "440-পথে NEVER" নিয়ম B4-তে বদলেছে। Halt-শাখায়
    // ঠিক 1টি report( (type connection, 440-বার্তা); reconnect-অংশে নেই।
    // (405-halt শাখা এই রিজিয়নের বাইরে — নিচে আলাদা চেক।)
    const c440 = region(INDEX, "if (policy.action === 'halt-notify') {", '// 405-recovery — stale WA Web version:', 'primary-440');
    const c440Code = stripLineComments(c440);
    assert.equal((c440Code.match(/report(?:\?\.)?\(/g) || []).length, 1, 'প্রাইমারি 440-পথে ঠিক 1টি report( (halt-শাখা) থাকবে');
    assert.ok(c440.includes("type: 'connection'"), '440-halt রিপোর্ট type connection নয়');
    assert.ok(c440.includes('440 কনফ্লিক্ট'), '440-halt রিপোর্টে 440-বার্তা নেই');
    // 405-halt: 3 বার fresh-version 405-এর পর halt + owner notice —
    // ঠিক 1টি report( (type connection, 405-বার্তা); refresh-শাখায় নেই।
    const c405 = region(INDEX, '// 405-recovery — stale WA Web version:', "// B4 — failed-no-retry (QR-close) is a sub-session rule:", 'primary-405');
    const c405Code = stripLineComments(c405);
    assert.equal((c405Code.match(/report(?:\?\.)?\(/g) || []).length, 1, 'প্রাইমারি 405-halt-শাখায় ঠিক 1টি report( থাকবে');
    assert.ok(c405.includes("type: 'connection'"), '405-halt রিপোর্ট type connection নয়');
    assert.ok(c405.includes('405'), '405-halt রিপোর্টে 405-বার্তা নেই');
    const rec = region(INDEX, "if (policy.action === 'restart-fast'", 'primeSock.ev.on(\'call\'', 'primary-reconnect');
    assert.ok(!/report(?:\?\.)?\(/.test(stripLineComments(rec)), 'প্রাইমারি reconnect-পথে report( আছে (NEVER)');
});

test('(U1-6 negative) sessionManager-এ report( শুধু হেল্পারেই (1টি); 401/515/reconnect-পথে নেই', () => {
    assert.equal(countReportCalls(SESSION_MANAGER), 1, 'sessionManager-এ report( ঠিক 1 বার (হেল্পার) থাকবে');
    const purge401 = region(SESSION_MANAGER, "if (policy.action === 'purge-401') {", "if (policy.action === 'failed-no-retry') {", 'sub-401');
    assert.ok(!/report(?:\?\.)?\(/.test(stripLineComments(purge401)), 'সাব-সেশন 401-purge-পথে report( আছে (NEVER)');
    assert.ok(!purge401.includes('_fireReporterReport'), 'সাব-সেশন 401-purge-পথে reporter-কল আছে (NEVER)');
    const rec = region(SESSION_MANAGER, "logSub('SUB-REC',", 'record.reconnectTimer = setTimeout', 'sub-reconnect');
    assert.ok(!/report(?:\?\.)?\(/.test(stripLineComments(rec)), 'সাব-সেশন reconnect-পথে report( আছে (NEVER)');
    assert.ok(!rec.includes('_fireReporterReport'), 'সাব-সেশন reconnect-পথে reporter-কল আছে (NEVER)');
});

test('(U1-6 negative) U1-6 wiring-এ hardcoded সিক্রেট/নম্বর/Mahiru নেই', () => {
    const parts = [
        region(INDEX, '// U1-6 (W1)', 'function getLiveAIKeyCounts', 'W1'),
        region(INDEX, "process.on('unhandledRejection'", '// HOTFIX: these handlers intentionally NEVER call process.exit', 'crash'),
        region(SESSION_MANAGER, '// U1-6 (W1/W7)', 'const SILENT_LOGGER', 'sm-load')
    ];
    for (const p of parts) {
        assert.ok(!/sk-[A-Za-z0-9]{10,}/.test(p), 'U1-6 wiring-এ sk- সিক্রেট-প্যাটার্ন আছে');
        assert.ok(!/ghp_[A-Za-z0-9]{10,}/.test(p), 'U1-6 wiring-এ GitHub টোকেন-প্যাটার্ন আছে');
        assert.ok(!/AIza[A-Za-z0-9_-]{10,}/.test(p), 'U1-6 wiring-এ Google key-প্যাটার্ন আছে');
        assert.ok(!/\+?8801[3-9]\d{8}/.test(p), 'U1-6 wiring-এ hardcoded BD নম্বর আছে');
        assert.ok(!p.includes('Mahiru'), 'U1-6 wiring-এ Mahiru থাকা চলবে না');
        assert.ok(!p.includes('getVerifiedQuote'), 'U1-6 wiring-এ getVerifiedQuote থাকা চলবে না');
    }
});

// ---------------------------------------------------------------------------
// U1-7 — lib/selfHealer.js (W8/W9) + index.js /health (W3, U1-6-এ মিস হওয়া)
// (source-level ONLY — index.js / selfHealer.js require করলে বট বুট হয়,
// তাই কখনো require নয়; শুধু সোর্স-টেক্সট পড়ে যাচাই)।
//
// যাচাই (three-upgrades-plan.md §2.2 W3/W8/W9 + §2.5 R1/R2/R3):
//  (1) W8: checkSocketHeartbeat tick-এ fire-and-forget flushQueue() —
//      guarded (try/catch + .catch), await নয়, শুধু OPEN সকেটে; tick-এ
//      report( নেই; reporter optional-require (লোড ব্যর্থ হলেও healer চলে)।
//  (2) W9: buildHealerReportText-এ additive reporter-সেকশন —
//      getReporterStats() থেকে শুধু counts (sent/queued/deduped/dropped/
//      summaries/queueLength/ledgerEntries); ledgerPath, per-signature
//      state, droppedCounts বা raw error-text নেই; পুরোনো আকৃতি অক্ষত।
//  (3) W3: /health-এ additive `reporter:` ফিল্ড — শুধু safe aggregate
//      (8টি কী); ledgerPath/signatures/droppedCounts/raw-text নেই;
//      guarded try/catch — reporter না থাকলে ফিল্ড বাদ, /health ভাঙে না।
//  (4) R3 single-wiring: selfHealer-এর crash-shield-এ (installGlobal-
//      CrashShield) report( নেই — index.js-ই একমাত্র crash-report পথ;
//      গোটা selfHealer.js-এও report( শূন্য।
// ---------------------------------------------------------------------------

test('(U1-7 W8) heartbeat-tick-এ fire-and-forget flushQueue() — guarded, await নয়, শুধু OPEN সকেটে', () => {
    const tick = region(HEALER, 'function checkSocketHeartbeat() {', 'Stage 1 S5 — active heartbeat', 'checkSocketHeartbeat');
    assert.ok(tick.includes('mayaErrorReporterMod?.flushQueue?.()'), 'tick-এ flushQueue() কল নেই');
    assert.ok(tick.includes('.catch(() => {})'), 'flush fire-and-forget .catch গার্ড নেই');
    assert.ok(tick.includes('try {'), 'flush try/catch গার্ড নেই');
    assert.ok(tick.includes('if (wsState === 1)'), 'flush শুধু OPEN সকেটে — wsState===1 গার্ড নেই');
    assert.ok(!tick.includes('await mayaErrorReporterMod'), 'flush await করা চলবে না (tick ব্লক হবে)');
    assert.ok(!tick.includes('await flushQueue'), 'flush await করা চলবে না (tick ব্লক হবে)');
    // tick-এ report( নেই (W8 শুধু flush — report নয়)।
    assert.equal(countReportCalls(tick), 0, 'heartbeat-tick-এ report( থাকা চলবে না');
    // tick-এর আগের আচরণ অক্ষত: outbox-flush + জম্বি-সকেট শাখা।
    assert.ok(tick.includes('flushPendingOutbox()'), 'আগের outbox-flush নেই');
    assert.ok(tick.includes('wsState === 3'), 'আগের জম্বি-সকেট শাখা নেই');
});

test('(U1-7 W8-load) selfHealer-এ reporter optional-require — লোড ব্যর্থ হলেও healer চলে', () => {
    assert.ok(HEALER.includes('let mayaErrorReporterMod = null'), 'reporter-mod ভ্যারিয়েবল নেই');
    assert.ok(HEALER.includes("mayaErrorReporterMod = require('./mayaErrorReporter')"), 'reporter require নেই');
    const load = region(HEALER, 'let mayaErrorReporterMod = null', 'const DATA_DIR', 'reporter-load');
    assert.ok(load.includes('} catch {}'), 'reporter-require try/catch-গার্ড নেই');
});

test('(U1-7 W9) buildHealerReportText-এ additive reporter-সেকশন — শুধু counts, নিষিদ্ধ কিছু নেই', () => {
    const rep = region(HEALER, 'function buildHealerReportText() {', 'function runDoctorDiagnostic', 'buildHealerReportText');
    assert.ok(rep.includes('getReporterStats'), 'reporter-সেকশনে getReporterStats() নেই');
    assert.ok(rep.includes('reporterSection'), 'additive reporterSection নেই');
    assert.ok(rep.includes('এরর রিপোর্টার'), 'রিপোর্টার-সেকশন শিরোনাম নেই');
    for (const k of ['rs.sent', 'rs.queued', 'rs.queueLength', 'rs.deduped', 'rs.dropped', 'rs.summaries', 'rs.ledgerEntries']) {
        assert.ok(rep.includes(k), 'reporter-সেকশনে ' + k + ' নেই');
    }
    // R2: ledger-পাথ / per-signature state / droppedCounts / raw-text নেই
    // (কমেন্টে উল্লেখ থাকতে পারে — কোড-অংশেই যাচাই)।
    const repCode = stripLineComments(rep);
    assert.ok(!repCode.includes('ledgerPath'), 'রিপোর্ট-সেকশনে ledgerPath থাকা চলবে না');
    assert.ok(!repCode.includes('signatures'), 'রিপোর্ট-সেকশনে per-signature state থাকা চলবে না');
    assert.ok(!repCode.includes('droppedCounts'), 'রিপোর্ট-সেকশনে droppedCounts থাকা চলবে না');
    // পুরোনো আকৃতি অক্ষত: হেলথ-হেডার + লাইভ-রিসোর্স + কুইক-কমান্ড।
    assert.ok(rep.includes('হেলথ স্কোর'), 'আগের হেলথ-হেডার নেই');
    assert.ok(rep.includes('লাইভ রিসোর্স'), 'আগের লাইভ-রিসোর্স সেকশন নেই');
    assert.ok(rep.includes('.heal logs'), 'আগের কুইক-কমান্ড (.heal logs) নেই');
    assert.ok(rep.includes('${reporterSection}'), 'reporterSection টেমপ্লেটে বসানো হয়নি');
    // সেকশনে report( নেই।
    assert.equal(countReportCalls(rep), 0, 'buildHealerReportText-এ report( থাকা চলবে না');
});

test("(U1-7 W3) /health-এ additive `reporter:` ফিল্ড — শুধু safe aggregate, guarded", () => {
    const health = region(INDEX, '// U1-7 (W3', 'const payload = JSON.stringify', 'health-reporter');
    assert.ok(health.includes('mayaErrorReporterMod?.getReporterStats?.()'), '/health-এ getReporterStats() নেই');
    assert.ok(health.includes('healthExtra.reporter = {'), 'healthExtra.reporter ফিল্ড নেই');
    for (const k of ['sent:', 'queued:', 'deduped:', 'dropped:', 'summaries:', 'queueLength:', 'ledgerEntries:', 'hasSenders:']) {
        assert.ok(health.includes(k), 'reporter-ফিল্ডে ' + k + ' নেই');
    }
    // R2: ledger-পাথ / per-signature state / droppedCounts / raw-text নেই
    // (কমেন্টে উল্লেখ থাকতে পারে — কোড-অংশেই যাচাই)।
    const healthCode = stripLineComments(health);
    assert.ok(!healthCode.includes('ledgerPath'), '/health reporter-ফিল্ডে ledgerPath থাকা চলবে না');
    assert.ok(!healthCode.includes('signatures'), '/health reporter-ফিল্ডে per-signature state থাকা চলবে না');
    assert.ok(!healthCode.includes('droppedCounts'), '/health reporter-ফিল্ডে droppedCounts থাকা চলবে না');
    assert.ok(!healthCode.includes('rs.reason') && !healthCode.includes('rs.message'), '/health reporter-ফিল্ডে raw error-text থাকা চলবে না');
    // Guarded: try/catch-এ — reporter না থাকলে ফিল্ড বাদ, /health ভাঙে না।
    assert.ok(health.includes('try {'), 'reporter-ফিল্ড try-গার্ড নেই');
    assert.ok(health.includes('} catch {}'), 'reporter-ফিল্ড catch-গার্ড নেই');
    assert.ok(health.includes('if (rs)'), 'reporter-অনুপস্থিতিতে ফিল্ড-বাদ গার্ড (if rs) নেই');
    // সংখ্যা-সুরক্ষা: NaN/undefined ফিল্ডে যাবে না।
    assert.ok(health.includes('Number.isFinite'), 'reporter-ফিল্ডে সংখ্যা-সুরক্ষা (Number.isFinite) নেই');
    // W3-এ report( নেই — শুধু stats-পড়া।
    assert.equal(countReportCalls(health), 0, '/health reporter-ফিল্ডে report( থাকা চলবে না');
});

test('(U1-7 R3) crash-shield-এ report() নেই — index.js-ই একমাত্র crash-report পথ', () => {
    const shield = region(HEALER, 'function installGlobalCrashShield() {', 'function formatUptime', 'crash-shield');
    assert.ok(shield.includes("process.on('unhandledRejection'"), 'shield-এ unhandledRejection হ্যান্ডলার নেই');
    assert.ok(shield.includes("process.on('uncaughtException'"), 'shield-এ uncaughtException হ্যান্ডলার নেই');
    assert.equal(countReportCalls(shield), 0, 'crash-shield-এ report( আছে (R3 single-wiring ভাঙা)');
    assert.ok(!shield.includes('mayaErrorReporterMod'), 'crash-shield-এ reporter-রেফারেন্স থাকা চলবে না');
    assert.ok(!shield.includes('flushQueue'), 'crash-shield-এ flushQueue থাকা চলবে না');
    // গোটা selfHealer.js-এ report( শূন্য — reporter-কল শুধু flushQueue (W8)।
    assert.equal(countReportCalls(HEALER), 0, 'selfHealer.js-এ report( থাকা চলবে না (W8 শুধু flush)');
    assert.ok(HEALER.includes('mayaErrorReporterMod?.flushQueue?.()'), 'W8 flushQueue-কল নেই');
});

test('(U1-7 negative) U1-7 wiring-এ hardcoded সিক্রেট/নম্বর/Mahiru নেই', () => {
    const parts = [
        region(HEALER, 'function checkSocketHeartbeat() {', 'Stage 1 S5 — active heartbeat', 'tick'),
        region(HEALER, 'function buildHealerReportText() {', 'function runDoctorDiagnostic', 'report-text'),
        region(INDEX, '// U1-7 (W3', 'const payload = JSON.stringify', 'health-reporter')
    ];
    for (const p of parts) {
        assert.ok(!/sk-[A-Za-z0-9]{10,}/.test(p), 'U1-7 wiring-এ sk- সিক্রেট-প্যাটার্ন আছে');
        assert.ok(!/ghp_[A-Za-z0-9]{10,}/.test(p), 'U1-7 wiring-এ GitHub টোকেন-প্যাটার্ন আছে');
        assert.ok(!/AIza[A-Za-z0-9_-]{10,}/.test(p), 'U1-7 wiring-এ Google key-প্যাটার্ন আছে');
        assert.ok(!/\+?8801[3-9]\d{8}/.test(p), 'U1-7 wiring-এ hardcoded BD নম্বর আছে');
        assert.ok(!p.includes('Mahiru'), 'U1-7 wiring-এ Mahiru থাকা চলবে না');
        assert.ok(!p.includes('getVerifiedQuote'), 'U1-7 wiring-এ getVerifiedQuote থাকা চলবে না');
    }
});
