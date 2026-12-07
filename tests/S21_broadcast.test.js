'use strict';
/**
 * Maya Stage 1 S21 — .bc 2-step safe broadcast (plan §3.4, §6 S21, §8 D-3).
 *
 * Verifies (plain node:test + node:assert/strict; all sends mocked — NEVER
 * a live broadcast against real contacts):
 *  T1  step-1 preview + pending persisted on disk, per-tenant file/key
 *      (data/tenants/<tenantId>/broadcast_pending.json, TTL 5 min)
 *  T2  empty message refused (usage hint); `.bc` bare → usage hint
 *  T3  confirm without pending → honest "no pending broadcast"
 *  T4  confirm sends via mocked safeSend with jittered rate-limit delays
 *      (existing settings gap 1800–4200ms + length term, never before the
 *      first send; delays recorded and range-checked)
 *  T5  honest report counts: sent (truthy safeSend) / failed (null return
 *      AND throw) / skipped (muted) — never "sent" when safeSend failed
 *  T6  D-3: muted / .chatbot-off targets NEVER sent (canSendTo false →
 *      skipped + counted); all-muted → zero sends
 *  T7  cross-tenant isolation: tenant A's pending/targets never touch
 *      tenant B (separate pending files, separate sends)
 *  T8  TTL expiry: confirm after 5 min refuses + clears the pending file
 *  T9  double-confirm is a no-op (second confirm sends nothing, reports
 *      the recorded counts); pending survives a module reload ("restart")
 *  T10 `.bc cancel` clears pending; confirm after cancel → no pending
 *  T11 over-cap refusal (existing maxBroadcastTargets, default 10):
 *      step 1 refuses, stages nothing
 *  T12 listInboxContacts: inbox-only, no groups/status/self, newest-first
 *  T13 main.js surgical wiring (source-level): one safeRequire, '.bc' in
 *      KNOWN_BUILTIN_CMDS, owner-only handler branch after the S7 .send
 *      branch with canSendTo=isChatbotReplyAllowed, no dead stub, and no
 *      BROADCAST_SEND intent wired anywhere
 *  T14 a message starting with "confirm" is staged as a message, not
 *      executed as the confirm subcommand
 *
 * No real data/ is touched: the test chdirs to a fresh tmp dir BEFORE
 * requiring broadcastEngine (tenantManager resolves TENANTS_ROOT_DIR from
 * process.cwd() at load time — same pattern as the S8 test).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const CD_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'contactDirectory.js'), 'utf8');
const ENGINE_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'broadcastEngine.js'), 'utf8');

// --- Temp cwd (must happen BEFORE requiring the engine) --------------------
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s21-'));
process.chdir(TMP_DIR);

const broadcastEngine = require(path.join(APP_ROOT, 'lib', 'broadcastEngine'));
const contactDirectory = require(path.join(APP_ROOT, 'lib', 'contactDirectory'));

after(() => {
    // S6 pattern: cwd আগে repo root-এ ফিরিয়ে নিতে হয় — TMP (cwd) মুছে
    // ফেললে node:test রানার cwd-রেজোলিউশনে আটকে যায় (hang)।
    try { process.chdir(APP_ROOT); } catch {}
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
});

const PHONE_A = '8801700000001'; // tenant A (non-root)
const PHONE_B = '8801700000002'; // tenant B (non-root)
const ROOT_PHONE = '8801869332798'; // root tenant (settings fallback)

function makeSock(phone) {
    return { user: { id: `${phone}@s.whatsapp.net` }, ev: { on: () => {} } };
}
const sockA = makeSock(PHONE_A);
const sockB = makeSock(PHONE_B);
const sockRoot = makeSock(ROOT_PHONE);

// Controllable clock + recorded sleep/random for deterministic TTL/delay tests.
let nowMs = Date.now();
const sleepCalls = [];
const sendCalls = [];
const deps = {
    now: () => nowMs,
    sleep: async (ms) => { sleepCalls.push(ms); },
    randomInt: () => 2000, // fixed jitter inside the 1800–4200ms gap
    contactDirectory
};

function resetMocks() {
    sleepCalls.length = 0;
    sendCalls.length = 0;
}

function pendingPathFor(tenantId) {
    return path.join(TMP_DIR, 'data', 'tenants', tenantId, 'broadcast_pending.json');
}

function readPending(tenantId) {
    const p = pendingPathFor(tenantId);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function writeIndex(tenantId, entries) {
    const dir = path.join(TMP_DIR, 'data', 'tenants', tenantId);
    fs.mkdirSync(dir, { recursive: true });
    const data = { entries: {} };
    for (const e of entries) {
        const key = e.phone || e.jid.split('@')[0];
        data.entries[key] = {
            jid: e.jid, phone: e.phone || '', lid: '', savedName: e.name || '',
            pushName: e.pushName || '', aliases: [], inInbox: e.inInbox !== false,
            lastSeenAt: e.lastSeenAt || 1000
        };
    }
    fs.writeFileSync(path.join(dir, 'contacts_index.json'), JSON.stringify(data, null, 2));
}

function inboxEntry(phone, name, lastSeenAt = 1000) {
    return { jid: `${phone}@s.whatsapp.net`, phone, name, lastSeenAt };
}

function mockSafeSend(behavior = {}) {
    // behavior: { [jid]: 'ok' | 'null' | 'throw' } — default 'ok'.
    return async (sock, jid, payload) => {
        sendCalls.push({ jid, text: payload?.text });
        const b = behavior[jid] || 'ok';
        if (b === 'null') return null;
        if (b === 'throw') throw new Error('mock send failure');
        return { key: { id: 'mocked' } };
    };
}

function mockCanSendTo(mutedJids = new Set()) {
    return async (jid) => !mutedJids.has(jid);
}

function startOk(tenantId, sock, message = 'হ্যালো সবাই') {
    const res = broadcastEngine.startBroadcast({ tenantId, message, sock, deps });
    assert.equal(res.ok, true, `startBroadcast must succeed: ${res.reply}`);
    return res;
}

// --- T1: step-1 preview + persisted pending -------------------------------
test('S21/T1: step 1 stages preview + persisted per-tenant pending (TTL 5 min)', () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন'), inboxEntry('8801700000012', 'সাকিব')]);
    resetMocks();
    const res = broadcastEngine.startBroadcast({ tenantId: PHONE_A, message: 'হ্যালো সবাই, কেমন আছো?', sock: sockA, deps });
    assert.equal(res.ok, true);
    assert.match(res.reply, /ব্রডকাস্ট প্রিভিউ/);
    assert.match(res.reply, /2 জন পাবে/);
    assert.match(res.reply, /রিপন/);
    assert.match(res.reply, /\.bc confirm/);
    assert.match(res.reply, /\.bc cancel/);
    assert.match(res.reply, /হ্যালো সবাই, কেমন আছো\?/);

    const p = pendingPathFor(PHONE_A);
    assert.ok(fs.existsSync(p), 'pending file must exist on disk');
    const saved = readPending(PHONE_A);
    assert.equal(saved.version, 1);
    assert.equal(saved.tenantId, PHONE_A, 'pending key/file must include tenantId');
    assert.equal(saved.message, 'হ্যালো সবাই, কেমন আছো?');
    assert.equal(saved.targets.length, 2);
    assert.equal(saved.status, 'pending');
    assert.equal(saved.expiresAt - saved.createdAt, 5 * 60 * 1000, 'TTL must be exactly 5 minutes');
    assert.equal(broadcastEngine.PENDING_TTL_MS, 5 * 60 * 1000);
    assert.equal(broadcastEngine.PENDING_FILENAME, 'broadcast_pending.json');
    // No pending for tenant B.
    assert.equal(readPending(PHONE_B), null);
    broadcastEngine.clearPending(PHONE_A);
});

// --- T2: empty message refused --------------------------------------------
test('S21/T2: empty message refused; bare .bc shows usage', async () => {
    const res = broadcastEngine.startBroadcast({ tenantId: PHONE_A, message: '   ', sock: sockA, deps });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'empty');
    assert.match(res.reply, /\.bc <মেসেজ>/);
    assert.equal(readPending(PHONE_A), null, 'refused start must stage nothing');

    const usage = await broadcastEngine.handleBcCommand(sockA, 'x@s.whatsapp.net', {}, '', { tenantId: PHONE_A });
    assert.equal(usage.handled, true);
    assert.match(usage.reply, /\.bc <মেসেজ>/);
    assert.match(usage.reply, /\.bc confirm/);
    assert.match(usage.reply, /\.bc cancel/);
});

// --- T3: confirm without pending ------------------------------------------
test('S21/T3: confirm without pending → honest "no pending broadcast"', async () => {
    broadcastEngine.clearPending(PHONE_A);
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'none');
    assert.match(res.reply, /কোনো pending ব্রডকাস্ট নেই/);
    assert.equal(sendCalls.length, 0, 'nothing must be sent');
});

// --- T4: rate-limited send loop -------------------------------------------
test('S21/T4: confirm sends via mocked safeSend with jittered delays (gap + length term)', async () => {
    writeIndex(PHONE_A, [
        inboxEntry('8801700000011', 'রিপন', 3000),
        inboxEntry('8801700000012', 'সাকিব', 2000),
        inboxEntry('8801700000013', 'রাকিব', 1000)
    ]);
    resetMocks();
    const msg = 'Hello'; // 5 chars → lengthMs = min(2200, 5*12) = 60
    startOk(PHONE_A, sockA, msg);
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(res.ok, true);
    assert.equal(res.report.sent, 3);
    assert.equal(res.report.total, 3);
    assert.equal(sendCalls.length, 3);
    assert.deepEqual(sendCalls.map((c) => c.jid), [
        '8801700000011@s.whatsapp.net', '8801700000012@s.whatsapp.net', '8801700000013@s.whatsapp.net'
    ]);
    // Delay between sends only (never before the first): 2 sleeps for 3 sends,
    // each = fixed jitter 2000 + lengthMs 60 = 2060 (inside 1800–4200 + length).
    const expectedDelay = 2000 + Math.min(2200, msg.length * 12);
    assert.deepEqual(sleepCalls, [expectedDelay, expectedDelay]);
    for (const d of sleepCalls) assert.ok(d >= 1800 && d <= 4200 + 2200, `delay ${d}ms must be inside the documented gap range`);
    broadcastEngine.clearPending(PHONE_A);
});

// --- T5: honest report counts ---------------------------------------------
test('S21/T5: honest report — sent / failed (null + throw) / skipped counted separately', async () => {
    writeIndex(PHONE_A, [
        inboxEntry('8801700000011', 'রিপন'),
        inboxEntry('8801700000012', 'সাকিব'),
        inboxEntry('8801700000013', 'রাকিব'),
        inboxEntry('8801700000014', 'তানভীর')
    ]);
    resetMocks();
    startOk(PHONE_A, sockA, 'আপডেট');
    const muted = new Set(['8801700000014@s.whatsapp.net']); // তানভীর muted
    const safeSend = mockSafeSend({
        '8801700000012@s.whatsapp.net': 'null', // safeSend returned null → NOT sent
        '8801700000013@s.whatsapp.net': 'throw' // safeSend threw → NOT sent
    });
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend, canSendTo: mockCanSendTo(muted), deps });
    assert.equal(res.ok, true);
    assert.deepEqual(
        { sent: res.report.sent, failed: res.report.failed, skipped: res.report.skipped, total: res.report.total },
        { sent: 1, failed: 2, skipped: 1, total: 4 }
    );
    assert.match(res.reply, /✅ 1 জনকে পাঠানো হয়েছে/);
    assert.match(res.reply, /❌ 2 জন ব্যর্থ/);
    assert.match(res.reply, /⏭️ 1 জন skipped/);
    // Muted target never reached safeSend; only 3 send attempts happened.
    assert.equal(sendCalls.length, 3);
    assert.ok(!sendCalls.some((c) => c.jid === '8801700000014@s.whatsapp.net'), 'muted target must never be sent to');
    // Persisted report matches.
    assert.deepEqual(readPending(PHONE_A).report, res.report);
    assert.equal(readPending(PHONE_A).status, 'sent');
    broadcastEngine.clearPending(PHONE_A);
});

// --- T6: D-3 — muted targets never sent ------------------------------------
test('S21/T6 (D-3): all-muted targets → zero sends, all skipped', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন'), inboxEntry('8801700000012', 'সাকিব')]);
    resetMocks();
    startOk(PHONE_A, sockA, 'নোটিশ');
    const res = await broadcastEngine.confirmBroadcast({
        tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(),
        canSendTo: mockCanSendTo(new Set(['8801700000011@s.whatsapp.net', '8801700000012@s.whatsapp.net'])),
        deps
    });
    assert.equal(res.report.sent, 0);
    assert.equal(res.report.failed, 0);
    assert.equal(res.report.skipped, 2);
    assert.equal(sendCalls.length, 0, 'D-3: muted targets must NEVER be sent to');
    assert.equal(sleepCalls.length, 0, 'no sends → no inter-send delays');
    assert.match(res.reply, /কাউকে পাঠানো যায়নি|⏭️ 2 জন skipped/);
    broadcastEngine.clearPending(PHONE_A);
});

// --- T7: cross-tenant isolation -------------------------------------------
test('S21/T7: cross-tenant isolation — A never touches B (targets + pending)', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন-A')]);
    writeIndex(PHONE_B, [inboxEntry('8801700000021', 'করিম-B')]);
    resetMocks();
    startOk(PHONE_A, sockA, 'শুধু A-র জন্য');
    // B has no pending of its own.
    assert.equal(readPending(PHONE_B), null);
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(res.report.sent, 1);
    assert.deepEqual(sendCalls.map((c) => c.jid), ['8801700000011@s.whatsapp.net']);
    assert.ok(!sendCalls.some((c) => c.jid.includes('000021')), "B's contact must never receive A's broadcast");
    assert.equal(readPending(PHONE_B), null, "B's pending file must not exist after A's broadcast");
    assert.equal(readPending(PHONE_A).tenantId, PHONE_A);
    broadcastEngine.clearPending(PHONE_A);

    // And B's own broadcast reaches only B.
    resetMocks();
    startOk(PHONE_B, sockB, 'শুধু B-র জন্য');
    const resB = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_B, sock: sockB, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(resB.report.sent, 1);
    assert.deepEqual(sendCalls.map((c) => c.jid), ['8801700000021@s.whatsapp.net']);
    broadcastEngine.clearPending(PHONE_B);
});

// --- T8: TTL expiry ---------------------------------------------------------
test('S21/T8: expired pending (TTL 5 min) → refused + cleared', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন')]);
    nowMs = Date.now();
    startOk(PHONE_A, sockA, 'মেয়াদি মেসেজ');
    assert.ok(readPending(PHONE_A), 'pending must exist before expiry');
    nowMs += 5 * 60 * 1000 + 1000; // past TTL
    resetMocks();
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'expired');
    assert.match(res.reply, /মেয়াদ শেষ/);
    assert.equal(sendCalls.length, 0, 'expired broadcast must send nothing');
    assert.equal(readPending(PHONE_A), null, 'expired pending must be cleared');
    nowMs = Date.now();
});

// --- T9: double-confirm no-op + restart persistence ------------------------
test('S21/T9: double-confirm is a no-op; pending survives module reload (restart)', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন'), inboxEntry('8801700000012', 'সাকিব')]);
    resetMocks();
    startOk(PHONE_A, sockA, 'একবারই যাবে');
    const first = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(first.ok, true);
    assert.equal(sendCalls.length, 2);

    // Simulate a restart: drop the module from the cache and re-require —
    // the persisted 'sent' record must still make confirm a no-op.
    delete require.cache[require.resolve(path.join(APP_ROOT, 'lib', 'broadcastEngine'))];
    const reloaded = require(path.join(APP_ROOT, 'lib', 'broadcastEngine'));
    assert.equal(reloaded.loadPending(PHONE_A).status, 'sent', 'pending must survive restart on disk');
    const second = await reloaded.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'already_sent');
    assert.match(second.reply, /ইতিমধ্যে পাঠানো হয়েছে/);
    assert.equal(sendCalls.length, 2, 'second confirm must send nothing');
    assert.deepEqual(second.report, first.report, 'second confirm reports the recorded counts');
    broadcastEngine.clearPending(PHONE_A);
});

// --- T10: cancel ------------------------------------------------------------
test('S21/T10: .bc cancel clears pending; confirm after cancel → no pending', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন')]);
    startOk(PHONE_A, sockA, 'বাতিল হবে');
    const cancelled = broadcastEngine.cancelBroadcast({ tenantId: PHONE_A, deps });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.reason, 'cancelled');
    assert.match(cancelled.reply, /বাতিল করা হয়েছে/);
    assert.equal(readPending(PHONE_A), null);
    resetMocks();
    const res = await broadcastEngine.confirmBroadcast({ tenantId: PHONE_A, sock: sockA, safeSend: mockSafeSend(), canSendTo: mockCanSendTo(), deps });
    assert.equal(res.reason, 'none');
    assert.equal(sendCalls.length, 0);

    const nothing = broadcastEngine.cancelBroadcast({ tenantId: PHONE_A, deps });
    assert.equal(nothing.ok, false);
    assert.equal(nothing.reason, 'none');
});

// --- T11: over-cap refusal --------------------------------------------------
test('S21/T11: over-cap (default 10) → step 1 refuses, stages nothing', () => {
    const many = [];
    for (let i = 0; i < 11; i++) many.push(inboxEntry(`88017000001${String(10 + i)}`, `বন্ধু${i}`));
    writeIndex(PHONE_A, many);
    assert.equal(broadcastEngine.getMaxBroadcastTargets(), 10, 'default cap must be the existing 10');
    const res = broadcastEngine.startBroadcast({ tenantId: PHONE_A, message: 'অনেক জন', sock: sockA, deps });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'over_cap');
    assert.match(res.reply, /সর্বোচ্চ 10 জন/);
    assert.equal(readPending(PHONE_A), null, 'over-cap start must stage nothing');
});

// --- T12: listInboxContacts -------------------------------------------------
test('S21/T12: listInboxContacts — inbox-only, no groups/status/self, newest-first', () => {
    writeIndex(PHONE_A, [
        inboxEntry('8801700000011', 'রিপন', 3000),
        inboxEntry('8801700000012', 'সাকিব', 1000)
    ]);
    // Non-inbox contact + group + status entries crafted straight into the file.
    const idxPath = path.join(TMP_DIR, 'data', 'tenants', PHONE_A, 'contacts_index.json');
    const data = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    data.entries['8801700000013'] = { jid: '8801700000013@s.whatsapp.net', phone: '8801700000013', savedName: 'নীরব', pushName: '', aliases: [], inInbox: false, lastSeenAt: 9999 };
    data.entries['group1'] = { jid: '120363000000000000@g.us', phone: '120363000000000000', savedName: 'গ্রুপ', pushName: '', aliases: [], inInbox: true, lastSeenAt: 9999 };
    data.entries['status'] = { jid: 'status@broadcast', phone: '', savedName: 'স্ট্যাটাস', pushName: '', aliases: [], inInbox: true, lastSeenAt: 9999 };
    data.entries[PHONE_A] = { jid: `${PHONE_A}@s.whatsapp.net`, phone: PHONE_A, savedName: 'নিজে', pushName: '', aliases: [], inInbox: true, lastSeenAt: 9999 };
    fs.writeFileSync(idxPath, JSON.stringify(data, null, 2));

    const list = contactDirectory.listInboxContacts(sockA);
    assert.deepEqual(list.map((c) => c.jid), ['8801700000011@s.whatsapp.net', '8801700000012@s.whatsapp.net'],
        'only inbox DMs, newest-first; non-inbox/group/status excluded');
    assert.equal(typeof contactDirectory.listInboxContacts, 'function');
    assert.ok(CD_SRC.includes('listInboxContacts'), 'accessor must exist in contactDirectory.js');
    // Ranking logic untouched: findContacts still exported + behaves.
    assert.equal(typeof contactDirectory.findContacts, 'function');
    const found = contactDirectory.findContacts(sockA, 'রিপন', { inboxOnly: true });
    assert.equal(found.length, 1);
    assert.equal(found[0].phone, '8801700000011');
});

// --- T13: main.js surgical wiring (source-level) ----------------------------
test('S21/T13: main.js wiring — require once, KNOWN set, owner-only branch, D-3 guard, no dead stub, no BROADCAST_SEND', () => {
    // One safeRequire, null fallback (boot never breaks if the module is absent).
    const requires = MAIN_SRC.match(/safeRequire\('\.\/lib\/broadcastEngine', null\)/g) || [];
    assert.equal(requires.length, 1, 'exactly one broadcastEngine require');

    // '.bc' in the KNOWN set (typo suggestions) + the one handler branch —
    // exactly twice, and nowhere else as code (comments use backticks).
    assert.ok(MAIN_SRC.includes("'.bc'"), "'.bc' must be in KNOWN_BUILTIN_CMDS");
    assert.equal((MAIN_SRC.match(/'\.bc'/g) || []).length, 2, "'.bc' must appear exactly twice (KNOWN set + handler branch)");

    // Handler branch exists, owner-only, after the S7 .send branch, with the
    // D-3 guard wired to isChatbotReplyAllowed — and no dead stub remains:
    // every '.bc' mention in the router is this one live branch.
    const bcBranch = MAIN_SRC.indexOf("if (base === '.bc')");
    assert.ok(bcBranch !== -1, ".bc handler branch must exist");
    const sendBranch = MAIN_SRC.indexOf("if (base === '.send'");
    assert.ok(sendBranch !== -1 && bcBranch > sendBranch, '.bc branch must sit after the S7 .send branch (after ITEM 6a guard)');
    const branchRegion = MAIN_SRC.slice(bcBranch, bcBranch + 1500);
    assert.ok(branchRegion.includes('requireOwner(false)'), '.bc must be owner-only (requireOwner)');
    assert.ok(branchRegion.includes('handleBcCommand'), '.bc must delegate to broadcastEngine.handleBcCommand');
    assert.ok(branchRegion.includes('canSendTo: (targetJid) => isChatbotReplyAllowed(targetJid)'),
        'D-3: canSendTo must be isChatbotReplyAllowed for every target');
    assert.ok(branchRegion.includes('resolveTenantIdentity'), 'tenantId must be resolved per-session');
    assert.ok(branchRegion.includes("broadcastEngineMod?.handleBcCommand"), 'missing engine must degrade gracefully, not crash');

    // BROADCAST_SEND is REJECTED as-is (plan §3.3 item 12): no intent/case/
    // handler for it may exist — only the explanatory comments may mention it.
    const codeLines = MAIN_SRC.split('\n').filter((l) => l.includes('BROADCAST_SEND') && !l.trim().startsWith('//') && !l.trim().startsWith('*'));
    assert.deepEqual(codeLines, [], `BROADCAST_SEND must not be wired as code: ${codeLines.join(' | ')}`);
    assert.ok(!/case\s+['"]BROADCAST_SEND['"]/.test(MAIN_SRC), 'no BROADCAST_SEND case');
    assert.ok(!ENGINE_SRC.includes('BROADCAST_SEND') || ENGINE_SRC.split('\n').every((l) => !l.includes('BROADCAST_SEND') || l.trim().startsWith('//') || l.trim().startsWith('*')),
        'engine must not implement BROADCAST_SEND either');
});

// --- T14: "confirm ..." as a message ----------------------------------------
test('S21/T14: ".bc confirm your booking" is staged as a message, not executed', async () => {
    writeIndex(PHONE_A, [inboxEntry('8801700000011', 'রিপন')]);
    resetMocks();
    const res = await broadcastEngine.handleBcCommand(sockA, 'x@s.whatsapp.net', {}, 'confirm your booking', { tenantId: PHONE_A, canSendTo: mockCanSendTo(), safeSend: mockSafeSend(), deps });
    assert.equal(res.handled, true);
    assert.match(res.reply, /ব্রডকাস্ট প্রিভিউ/);
    assert.equal(sendCalls.length, 0, 'staging a message must send nothing');
    const saved = readPending(PHONE_A);
    assert.equal(saved.message, 'confirm your booking');
    assert.equal(saved.status, 'pending');
    broadcastEngine.clearPending(PHONE_A);
});

// --- Root tenant sanity -----------------------------------------------------
test('S21/T15: root tenant resolves to its own pending file (no cross-tenant leak)', () => {
    // Root tenant's dir is 'root' (not the phone number).
    writeIndex('root', [inboxEntry('8801700000099', 'রুট-বন্ধু')]);
    const res = broadcastEngine.startBroadcast({ tenantId: 'root', message: 'রুট মেসেজ', sock: sockRoot, deps });
    assert.equal(res.ok, true);
    assert.ok(fs.existsSync(pendingPathFor('root')), 'root pending file must be data/tenants/root/broadcast_pending.json');
    assert.equal(readPending('root').tenantId, 'root');
    assert.equal(readPending(PHONE_A), null);
    broadcastEngine.clearPending('root');
});
