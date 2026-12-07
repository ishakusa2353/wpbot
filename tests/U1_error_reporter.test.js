'use strict';
/**
 * Maya U1-2 — mayaErrorReporter: dedup / rate-limit / queue / disk-ledger.
 *
 * যাচাই (three-upgrades-plan.md §2.4):
 *  (1) Mask 8 কেস — প্রতিটি secret-পরিবার (আউটপুটে secret-এর substring নেই)
 *  (2) Mask-ক্রম — দুই ভিন্ন secret-এ এক signature; relative-পাথ থাকে, absolute নয়
 *  (3) Signature — একই এরর ভিন্ন line:col → এক; ভিন্ন ফাংশন/কমান্ড → ভিন্ন
 *  (4) Dedup/cooldown — এক signature 5 বার → 1 কার্ড; cooldown-শেষে ≥3 → ঠিক 1 summary
 *  (5) Rate-limit/burst — ঘণ্টায় 11তম → queue; 5 মিনিটে 4র্থ → queue; queue-cap পেরোলে droppedCounts বাড়ে
 *  (6) Send-loop গার্ড — দুটো send-ই throw → {ok:false}, throw নয়; send-এর ভেতর থেকে report() → reentrant-return
 *  (7) Disk-ledger — atomic-write → read-back; corrupt → .bak; 51তম এন্ট্রিতে oldest বাদ; 8 দিনের পুরোনো retention-এ মোছে
 *  (8) কার্ড-ফরম্যাট — header/type/file/Dhaka-সময়/কারণ/stack/বাটন; 6 ফ্রেমের বেশি কাটা; 3000-অক্ষর সীমা; backtick-গোনা সমান
 *  (9) Wiring-mock — boundary-listener count===3 → ঠিক 1 auto-disable রিপোর্ট; diagnostics-mask
 *  (10) Fault-injection end-to-end mock — কমান্ড-throw → 1 রিপোর্ট; send-throw → text-fallback → queue; duplicate → dedup; stack-এ secret → mask
 *  (11) enabled=false — {ok:false, disabled:true}; কোনো কার্ড/queue/ledger নয় (coordinator fix, U1-2: settings-ফ্ল্যাগ সম্মান করা হয়)
 *  (12) U1-6 — flushQueue(): queue-তে থাকা কার্ড পাঠানো (reconnect-flush + piggyback); senders দিয়ে সরাসরি, report() নয়
 *  (13) U1-7 send-loop fault-injection — flush চলাকালীন দ্বিতীয় flush → {busy:true}, ডুপ্লিকেট send নয়; sync-throw sender-এও queue অক্ষত + throw নয়; /health reporter-ফিল্ড projection শুধু safe aggregate
 *
 * সময়-নির্ভর কেসে injectable clock (setClockForTests) — আসল sleep নেই।
 * Disk-পরীক্ষায় fs.mkdtempSync(os.tmpdir()) — work-ডিরের data/ ছোঁয়া হয় না।
 *
 * Run: node tests/U1_error_reporter.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const reporter = require('../lib/mayaErrorReporter');
const mayaProfile = require('../lib/mayaProfile');

const BASE_TIME = 1793000000000; // নির্দিষ্ট শুরুর সময় (injectable clock)
let nowMs = BASE_TIME;

function tmpLedger() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-errrep-'));
    return { dir, file: path.join(dir, 'maya_error_reports.json') };
}

/** প্রতিটি টেস্টের শুরু: state শূন্য + ঘড়ি BASE_TIME-এ + tmp-ledger। */
function freshLedger() {
    const t = tmpLedger();
    nowMs = BASE_TIME;
    reporter.resetForTests();
    reporter.setClockForTests(() => nowMs);
    reporter.setLedgerPathForTests(t.file);
    reporter.setSenders({ sendCard: null, sendText: null });
    // সব টেস্ট STANDARD-প্রোফাইলের ডিফল্ট সীমায় চলে (10/ঘণ্টা, ledger 50,
    // stack 6) — লাইভ হোস্ট ULTRA হলে (এই VM-ই ULTRA) সীমা বদলে যেত
    // (U1-4), টেস্ট ভঙ্গুর হতো। প্রোফাইল-কেস (U1-4) নিজে scanner বদলায়।
    mayaProfile._setScannerForTests({ getHardwareSnapshot: () => ({ ramTotalMb: 4096, diskFreeMb: 40000, diskTotalMb: 40000, vcpu: 2 }) });
    mayaProfile._clearCacheForTests();
    return t;
}

function fakeSenders() {
    const cards = [];
    const texts = [];
    const senders = {
        sendCard: async (card, meta) => { cards.push({ card, meta }); },
        sendText: async (text, meta) => { texts.push({ text, meta }); }
    };
    return { senders, cards, texts };
}

function errInput(over = {}) {
    return {
        type: 'command',
        message: 'boom: something failed',
        file: 'commands/ping.js',
        function: 'run',
        command: '.ping',
        stack: 'Error: boom\n    at run (commands/ping.js:10:5)\n    at node:internal/process/task_queues:95:5',
        sessionLabel: 'primary',
        ...over
    };
}

// ---------------------------------------------------------------------------
// (1) Mask — 8টি secret-পরিবার (কোনো আউটপুটে secret-এর substring নেই)
// ---------------------------------------------------------------------------

test('(1) mask — 8টি secret-পরিবার, আউটপুটে secret-এর কোনো অংশ নেই', () => {
    const cases = [
        ['Gemini key', 'AIza' + 'A'.repeat(30)],
        ['Groq key', 'gsk_' + 'a'.repeat(30)],
        ['GitHub token', 'ghp_' + 'x'.repeat(36)],
        ['JWT', 'eyJ' + 'a'.repeat(20) + '.eyJ' + 'b'.repeat(20) + '.eyJ' + 'c'.repeat(20)],
        ['DB URI', 'mongodb+srv://user:pass123@cluster0.example.net/db'],
        ['ENV assignment', 'GEMINI_API_KEY=AIzaSecretValue123456'],
        ['BD phone', '+8801869332798'],
        ['LID', '123456789012345678']
    ];
    for (const [name, secret] of cases) {
        const out = reporter.maskText('error happened with ' + secret + ' end');
        assert.notEqual(out, reporter.MASKING_FAILED, name + ': masking ব্যর্থ হওয়া চলবে না');
        assert.ok(!out.includes(secret), name + ': আউটপুটে পুরো secret আছে');
        // secret-এর মাঝের অংশটুকুও থাকা চলবে না (BD ফোনের শেষ ২ অঙ্ক বাদে)
        if (name !== 'BD phone') {
            assert.ok(!out.includes(secret.slice(4, 14)), name + ': আউটপুটে secret-এর অংশ আছে');
        } else {
            assert.ok(!out.includes('6933279'), name + ': ফোনের মাঝের অঙ্ক ফাঁস হয়েছে');
            assert.ok(out.includes('••••••'), name + ': মাস্ক-চিহ্ন নেই');
        }
        if (name === 'LID') assert.ok(out.includes('[LID]'), 'LID -> [LID] হয়নি');
    }
});

// ---------------------------------------------------------------------------
// (2) Mask-ক্রম — দুই ভিন্ন secret-এ এক signature; relative থাকে, absolute নয়
// ---------------------------------------------------------------------------

test('(2) mask-ক্রম — দুই ভিন্ন secret-এ এক signature; relative-পাথ থাকে, absolute নয়', () => {
    const s1 = reporter.buildSignature({
        type: 'command', message: 'api_key=AAAAAAAAAAAAAAAAAAAA failed',
        file: 'a.js', function: 'run'
    });
    const s2 = reporter.buildSignature({
        type: 'command', message: 'api_key=BBBBBBBBBBBBBBBBBBBB failed',
        file: 'a.js', function: 'run'
    });
    assert.equal(s1, s2, 'মাস্কের পরে দুই ভিন্ন secret একই signature দেবে');

    // cwd-র ভেতরের পাথ relative হয় (থাকে), বাইরের absolute ঢাকা পড়ে
    const cwd = process.cwd();
    const rel = reporter.maskText('failed at ' + cwd + '/lib/x.js:10');
    assert.ok(rel.includes('lib/x.js'), 'relative-পাথ থাকবে: ' + rel);
    assert.ok(!rel.includes(cwd), 'cwd absolute-আকারে থাকা চলবে না');
    const abs = reporter.maskText('failed at /etc/maya/secrets.json');
    assert.ok(abs.includes('[SERVER_PATH]'), 'বাইরের absolute-পাথ ঢাকা পড়বে: ' + abs);
    assert.ok(!abs.includes('/etc/maya/secrets.json'), 'absolute-পাথ ফাঁস হয়েছে');
});

// ---------------------------------------------------------------------------
// (3) Signature — line:col বদলে এক; ফাংশন/কমান্ড বদলে ভিন্ন
// ---------------------------------------------------------------------------

test('(3) signature — একই এরর ভিন্ন line:col → এক; ভিন্ন ফাংশন/কমান্ড → ভিন্ন', () => {
    const base = { type: 'command', message: 'boom at file.js:12:34', file: 'commands/ping.js', function: 'run', command: '.ping' };
    const otherLine = { ...base, message: 'boom at file.js:99:2' };
    assert.equal(
        reporter.buildSignature(base), reporter.buildSignature(otherLine),
        'শুধু line:col বদলালে signature একই থাকবে'
    );
    const otherFn = { ...base, function: 'exec' };
    assert.notEqual(
        reporter.buildSignature(base), reporter.buildSignature(otherFn),
        'ভিন্ন ফাংশনে ভিন্ন signature হবে'
    );
    const otherCmd = { ...base, command: '.pong' };
    assert.notEqual(
        reporter.buildSignature(base), reporter.buildSignature(otherCmd),
        'ভিন্ন কমান্ডে ভিন্ন signature হবে'
    );
});

// ---------------------------------------------------------------------------
// (4) Dedup/cooldown — 5 বার → 1 কার্ড; cooldown-শেষে ≥3 → ঠিক 1 summary
// ---------------------------------------------------------------------------

test('(4) dedup/cooldown — এক signature 5 বার → 1 কার্ড; cooldown-শেষে ≥3 → ঠিক 1 summary', async () => {
    freshLedger();
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);

    for (let i = 0; i < 5; i++) {
        nowMs += 1000;
        const r = await reporter.report(errInput());
        if (i === 0) assert.equal(r.sent, true, 'প্রথমবার কার্ড যাবে');
        else assert.equal(r.deduped, true, 'cooldown-এর ভেতরে dedup হবে');
    }
    assert.equal(cards.length, 1, '5 বারে 1টি কার্ড');
    assert.equal(reporter.getReporterStats().deduped, 4);

    // Cooldown (15 মিনিট) পেরিয়ে গেলে — repeats (4) >= 3, তাই summary
    nowMs += 900000 + 1000;
    const r6 = await reporter.report(errInput());
    assert.equal(r6.sent, true, 'cooldown-শেষে আবার কার্ড যাবে');
    assert.equal(r6.summary, true, 'এটি summary-কার্ড হবে');
    assert.equal(cards.length, 2, 'মোট 2টি কার্ড (1 সাধারণ + 1 summary)');
    assert.match(cards[1].card, /সারাংশ/, 'summary-কার্ডে "সারাংশ" লেখা থাকবে');
    assert.equal(reporter.getReporterStats().summaries, 1, 'ঠিক 1টি summary');

    // Summary-এর পরপরই আবার একই এরর — dedup, দ্বিতীয় summary নয়
    nowMs += 1000;
    const r7 = await reporter.report(errInput());
    assert.equal(r7.deduped, true);
    assert.equal(cards.length, 2, 'দ্বিতীয় summary যাওয়া চলবে না');
    assert.equal(reporter.getReporterStats().summaries, 1);
});

// ---------------------------------------------------------------------------
// (5) Rate-limit/burst — ঘণ্টায় 11তম → queue; 5 মিনিটে 4র্থ → queue;
//     queue-cap পেরোলে droppedCounts বাড়ে
// ---------------------------------------------------------------------------

test('(5a) burst — 5 মিনিটে 4র্থ ভিন্ন রিপোর্ট queue-তে যায়', async () => {
    freshLedger();
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    for (let i = 0; i < 4; i++) {
        const r = await reporter.report(errInput({ file: 'commands/b' + i + '.js', command: '.b' + i }));
        if (i < 3) assert.equal(r.sent, true, 'প্রথম 3টি যাবে');
        else {
            assert.equal(r.queued, true, '4র্থটি queue-তে যাবে');
            assert.equal(r.queuedReason, 'burst');
        }
    }
    assert.equal(cards.length, 3);
    assert.equal(reporter.getReporterStats().queueLength, 1);
});

test('(5b) hourly-cap — ঘণ্টায় 11তম রিপোর্ট queue-তে যায়', async () => {
    freshLedger();
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    // burst-উইন্ডো (5 মিনিট) এড়াতে প্রতি 3টির পরে ঘড়ি এগিয়ে নেওয়া হয়
    for (let i = 0; i < 10; i++) {
        if (i > 0 && i % 3 === 0) nowMs += 301000;
        const r = await reporter.report(errInput({ file: 'commands/h' + i + '.js', command: '.h' + i }));
        assert.equal(r.sent, true, 'ঘণ্টায় 10টির ভেতরে ' + (i + 1) + ' নম্বর যাবে');
    }
    assert.equal(cards.length, 10);
    nowMs += 1000;
    const r11 = await reporter.report(errInput({ file: 'commands/h10.js', command: '.h10' }));
    assert.equal(r11.queued, true, '11তমটি queue-তে যাবে');
    assert.equal(r11.queuedReason, 'hourly-cap');
    assert.equal(cards.length, 10, '11তম কার্ড পাঠানো হয়নি');
});

test('(5c) queue-cap — 26তম queue-এন্ট্রিতে সবচেয়ে পুরোনো বাদ, droppedCounts বাড়ে', async () => {
    freshLedger(); // sender নেই — সব report queue-তে যায়
    let firstSig = null;
    for (let i = 0; i < 26; i++) {
        const r = await reporter.report(errInput({ file: 'commands/q' + i + '.js', command: '.q' + i }));
        assert.equal(r.queued, true);
        assert.equal(r.queuedReason, 'no-sender');
        if (i === 0) firstSig = r.signature;
    }
    const stats = reporter.getReporterStats();
    assert.equal(stats.queueLength, 25, 'queue-cap 25');
    assert.equal(stats.dropped, 1, '1টি oldest বাদ গেছে');
    const droppedTotal = Object.values(stats.droppedCounts).reduce((a, b) => a + b, 0);
    assert.ok(droppedTotal >= 1, 'droppedCounts বেড়েছে');
    assert.equal(stats.droppedCounts[firstSig], 1, 'বাদ যাওয়া oldest-এর signature-ই গোনা হয়েছে');
    const queue = reporter.getQueueForTests();
    assert.ok(!queue.some((e) => e.signature === firstSig), 'queue-তে oldest আর নেই');
});

// ---------------------------------------------------------------------------
// (6) Send-loop গার্ড — দুটো send-ই throw → {ok:false}, throw নয়;
//     send-এর ভেতর থেকে report() → reentrant-return
// ---------------------------------------------------------------------------

test('(6a) send-loop গার্ড — দুটো send-ই throw → {ok:false, queued:true}, throw নয়', async () => {
    freshLedger();
    let cardTried = 0;
    let textTried = 0;
    reporter.setSenders({
        sendCard: async () => { cardTried++; throw new Error('card down'); },
        sendText: async () => { textTried++; throw new Error('text down'); }
    });
    let threw = false;
    let r = null;
    try {
        r = await reporter.report(errInput());
    } catch (_) {
        threw = true;
    }
    assert.equal(threw, false, 'report() কখনো throw করে না');
    assert.equal(r.ok, false);
    assert.equal(r.queued, true);
    assert.equal(r.queuedReason, 'send-failed');
    assert.equal(cardTried, 1, 'sendCard একবার চেষ্টা হয়েছে');
    assert.equal(textTried, 1, 'fallback sendText একবার চেষ্টা হয়েছে');
    assert.equal(reporter.getReporterStats().queueLength, 1);
});

test('(6b) send-loop গার্ড — send-এর ভেতর থেকে report() → reentrant-return, আবার send নয়', async () => {
    freshLedger();
    const cards = [];
    let innerPromise = null;
    reporter.setSenders({
        sendCard: async (card) => {
            cards.push(card);
            // send-এর ভেতর থেকে আরেকটি report() — recursion হওয়া চলবে না
            innerPromise = reporter.report(errInput({ message: 'inner boom', file: 'lib/inner.js', function: 'tick', command: '' }));
        },
        sendText: async () => { throw new Error('text should not be called'); }
    });
    const outer = await reporter.report(errInput());
    assert.equal(outer.sent, true);
    assert.equal(cards.length, 1, 'বাইরের report-এই শুধু 1টি কার্ড গেছে');
    const inner = await innerPromise;
    assert.equal(inner.reentrant, true, 'ভেতরের report reentrant-ভাবে ফিরেছে');
    assert.equal(inner.queued, true, 'ভেতরের report disk-queue-তে গেছে');
    assert.equal(cards.length, 1, 'ভেতরের report আবার send করেনি');
    assert.equal(reporter.getReporterStats().queueLength, 1);
});

// ---------------------------------------------------------------------------
// (7) Disk-ledger — atomic-write → read-back; corrupt → .bak;
//     51তম এন্ট্রিতে oldest বাদ; 8 দিনের পুরোনো retention-এ মোছে
// ---------------------------------------------------------------------------

test('(7a) disk-ledger — atomic-write → read-back (version/reports/droppedCounts/updatedAt)', async () => {
    const t = freshLedger();
    const r = await reporter.report(errInput());
    assert.equal(r.queued, true, 'sender নেই বলে queue-তে গেছে');
    const raw = JSON.parse(fs.readFileSync(t.file, 'utf8'));
    assert.equal(raw.version, 1);
    assert.equal(raw.reports.length, 1);
    assert.equal(raw.reports[0].signature, r.signature);
    assert.equal(raw.reports[0].status, 'queued');
    assert.deepEqual(raw.droppedCounts, {});
    assert.ok(Number(raw.updatedAt) > 0);
});

test('(7b) disk-ledger — corrupt মূল ফাইল হলে .bak থেকে ফেরত', async () => {
    const t = freshLedger();
    const good = {
        version: 1,
        reports: [{
            signature: 'abc123-good-bak', type: 'command', file: 'x.js', command: '',
            sessionLabel: '', reason: 'old', status: 'sent', count: 2,
            firstAt: nowMs - 1000, lastAt: nowMs - 1000
        }],
        droppedCounts: {},
        updatedAt: nowMs
    };
    fs.writeFileSync(t.file, JSON.stringify(good));
    fs.writeFileSync(t.file + '.bak', JSON.stringify(good));
    fs.writeFileSync(t.file, 'THIS IS NOT JSON {{{');
    // state শূন্য করে আবার লোড — corrupt মূল ফাইল .bak-এ ফিরবে
    reporter.resetForTests();
    reporter.setClockForTests(() => nowMs);
    reporter.setLedgerPathForTests(t.file);
    await reporter.report(errInput({ file: 'commands/other.js', command: '.other' }));
    const led = reporter.getLedgerForTests();
    assert.ok(led.reports.some((e) => e.signature === 'abc123-good-bak'), '.bak-এর এন্ট্রি ফিরে এসেছে');
});

test('(7c) disk-ledger — 51তম এন্ট্রিতে সবচেয়ে পুরোনো বাদ (cap 50)', async () => {
    freshLedger();
    let firstSig = null;
    for (let i = 0; i < 51; i++) {
        const r = await reporter.report(errInput({ file: 'commands/L' + i + '.js', command: '.L' + i }));
        if (i === 0) firstSig = r.signature;
    }
    const led = reporter.getLedgerForTests();
    assert.equal(led.reports.length, 50, 'ledger-cap 50');
    assert.ok(!led.reports.some((e) => e.signature === firstSig), 'oldest এন্ট্রি বাদ গেছে');
    // firstSig দুবার গোনা হয় — একবার queue-cap (২৬তম রিপোর্টে queue থেকে
    // oldest বাদ) + একবার ledger-cap (৫১তম এন্ট্রিতে ledger থেকে oldest
    // বাদ); দুটোই আলাদা রেকর্ডের loss, তাই মোট 2
    assert.equal(led.droppedCounts[firstSig], 2, 'ledger-eviction-ও গোনা হয়েছে');
});

test('(7d) disk-ledger — 8 দিনের পুরোনো এন্ট্রি retention-এ মোছে', async () => {
    const t = freshLedger();
    const stale = {
        version: 1,
        reports: [
            {
                signature: 'old-entry-sig', type: 'command', file: 'old.js', command: '',
                sessionLabel: '', reason: 'stale', status: 'sent', count: 1,
                firstAt: nowMs - 8 * 86400000, lastAt: nowMs - 8 * 86400000
            },
            {
                signature: 'fresh-sig', type: 'command', file: 'new.js', command: '',
                sessionLabel: '', reason: 'fresh', status: 'sent', count: 1,
                firstAt: nowMs - 1000, lastAt: nowMs - 1000
            }
        ],
        droppedCounts: {},
        updatedAt: nowMs
    };
    fs.writeFileSync(t.file, JSON.stringify(stale));
    reporter.resetForTests();
    reporter.setClockForTests(() => nowMs);
    reporter.setLedgerPathForTests(t.file);
    await reporter.report(errInput());
    const led = reporter.getLedgerForTests();
    assert.ok(!led.reports.some((e) => e.signature === 'old-entry-sig'), '8 দিনের পুরোনো এন্ট্রি মুছে গেছে');
    assert.ok(led.reports.some((e) => e.signature === 'fresh-sig'), 'তাজা এন্ট্রি আছে');
});

// ---------------------------------------------------------------------------
// (8) কার্ড-ফরম্যাট — header/type/file/Dhaka-সময়/কারণ/stack/বাটন;
//     6 ফ্রেমের বেশি কাটা; 3000-অক্ষর সীমা; backtick-গোনা সমান
// ---------------------------------------------------------------------------

test('(8) কার্ড-ফরম্যাট — header/type/file/Dhaka-সময়/কারণ/stack/বাটন; 6 ফ্রেম; 3000 অক্ষর; balanced backtick', () => {
    const stack = Array.from({ length: 10 }, (_, i) => '    at fn' + i + ' (commands/x.js:' + (10 + i) + ':5)').join('\n');
    const card = reporter.buildErrorCard({
        type: 'command', file: 'commands/ping.js', command: '.ping',
        reason: 'boom `tick` here', stack, sessionLabel: 'primary'
    });
    assert.match(card, /মায়া এরর রিপোর্ট/, 'header আছে');
    assert.match(card, /কমান্ড এরর/, 'type-লেবেল আছে');
    assert.match(card, /commands\/ping\.js/, 'file আছে');
    assert.match(card, /🕐 সময়: \S+/, 'Dhaka-সময় লাইন আছে');
    assert.match(card, /📝 কারণ: boom/, 'কারণ আছে');
    assert.match(card, /🧵 স্ট্যাক:/, 'stack-অংশ আছে');
    assert.match(card, /\.dash/, 'বাটন-হিন্ট .dash আছে');
    assert.match(card, /\.heal logs/, 'বাটন-হিন্ট .heal logs আছে');
    assert.ok(reporter.hasBalancedBackticks(card), 'backtick-গোনা সমান');
    assert.ok(!card.includes('`tick`'), 'কারণের backtick fence ভাঙতে পারবে না');
    const atLines = card.split('\n').filter((l) => l.trim().startsWith('at '));
    assert.ok(atLines.length <= 6, 'স্ট্যাক সর্বোচ্চ 6 ফ্রেম: পাওয়া গেছে ' + atLines.length);

    // 3000-অক্ষর সীমা — বিশাল reason + stack দিলেও কার্ড সীমার ভেতরে
    const bigStack = 'Error: big\n' + Array.from({ length: 50 }, (_, i) => '    at f' + i + ' (a/b' + i + '.js:1:1)').join('\n');
    const big = reporter.buildErrorCard({ type: 'crash', file: 'index.js', reason: 'x'.repeat(5000), stack: bigStack });
    assert.ok(big.length <= 3000, 'কার্ড 3000 অক্ষরের ভেতরে: ' + big.length);
    assert.ok(reporter.hasBalancedBackticks(big), 'লম্বা কার্ডেও backtick-গোনা সমান');
});

// ---------------------------------------------------------------------------
// (9) Wiring-mock — boundary-listener count===3 → ঠিক 1 auto-disable রিপোর্ট
// ---------------------------------------------------------------------------

test('(9) wiring-mock — boundary-listener count===3 → ঠিক 1 auto-disable রিপোর্ট; diagnostics-mask', async () => {
    freshLedger();
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);

    const ignored = await reporter.onBoundaryFailure({ name: 'test-plugin', count: 2, lastError: new Error('first fail') });
    assert.equal(ignored.ignored, true, 'count 2 উপেক্ষা করা হবে');
    assert.equal(cards.length, 0);

    const r1 = await reporter.onBoundaryFailure({ name: 'test-plugin', count: 3, lastError: new Error('third fail') });
    assert.equal(r1.sent, true, 'count===3-এ auto-disable রিপোর্ট যাবে');
    assert.equal(cards.length, 1);
    assert.match(cards[0].card, /প্লাগইন/, 'কার্ডে প্লাগইন-প্রসঙ্গ আছে');
    assert.match(cards[0].card, /auto-disable/, 'কার্ডে auto-disable আছে');

    // একই প্লাগইন আবার count===3 দিলেও dedup — দ্বিতীয় কার্ড নয়
    const r2 = await reporter.onBoundaryFailure({ name: 'test-plugin', count: 3, lastError: new Error('third fail') });
    assert.equal(r2.deduped, true);
    assert.equal(cards.length, 1, 'ঠিক 1টি auto-disable রিপোর্ট');

    // diagnostics-mask: pluginFailures-এর lastError-এ secret থাকলে ঢাকা পড়ে
    const masked = reporter.maskText('plugin bad failed: api_key=ZZZZZZZZZZZZZZZZZZZZ token=abc123');
    assert.ok(!masked.includes('ZZZZZZZZZZZZZZZZZZZZ'), 'diagnostics-এ secret ফাঁস হয়নি');
});

// ---------------------------------------------------------------------------
// (10) Fault-injection end-to-end mock
// ---------------------------------------------------------------------------

test('(10) fault-injection E2E mock — কমান্ড-throw → 1 রিপোর্ট; send-throw → text-fallback → queue; duplicate → dedup; stack-এ secret → mask', async () => {
    freshLedger();
    const { senders, cards, texts } = fakeSenders();
    reporter.setSenders(senders);

    // কমান্ড-throw → 1 রিপোর্ট
    const r1 = await reporter.report(errInput({
        type: 'command', message: 'command threw: boom', file: 'commands/x.js',
        function: 'run', command: '.x'
    }));
    assert.equal(r1.sent, true);
    assert.equal(cards.length, 1);

    // duplicate → dedup
    const r2 = await reporter.report(errInput({
        type: 'command', message: 'command threw: boom', file: 'commands/x.js',
        function: 'run', command: '.x'
    }));
    assert.equal(r2.deduped, true);
    assert.equal(cards.length, 1, 'duplicate-এ দ্বিতীয় কার্ড নয়');

    // send-throw → text-fallback চেষ্টা → দুটোই ব্যর্থ → queue
    let cardTried = 0;
    let textTried = 0;
    reporter.setSenders({
        sendCard: async () => { cardTried++; throw new Error('card down'); },
        sendText: async () => { textTried++; throw new Error('text down'); }
    });
    const r3 = await reporter.report(errInput({
        type: 'crash', message: 'process crash', file: 'index.js', function: 'main', command: ''
    }));
    assert.equal(r3.ok, false);
    assert.equal(r3.queued, true);
    assert.equal(r3.queuedReason, 'send-failed');
    assert.equal(cardTried, 1);
    assert.equal(textTried, 1);
    assert.equal(texts.length, 0, 'ব্যর্থ sendText-এ কোনো text যায়নি');

    // stack-এ secret → মাস্ক হয়ে কার্ডে যায়
    reporter.setSenders(senders);
    const secret = 'sk-' + 'S'.repeat(40);
    const r4 = await reporter.report(errInput({
        type: 'command', message: 'fail', file: 'commands/y.js',
        function: 'run', command: '.y',
        stack: 'Error: fail\n    at run (commands/y.js:5:3)\n    at call (' + secret + ')'
    }));
    assert.equal(r4.sent, true);
    const sentCard = cards[cards.length - 1].card;
    assert.ok(!sentCard.includes(secret), 'stack-এর secret কার্ডে ফাঁস হয়নি');
    assert.ok(!sentCard.includes('S'.repeat(40)), 'secret-এর অংশও কার্ডে নেই');
});

// ---------------------------------------------------------------------------
// বাড়তি: sender না থাকলে queue + stats + sock-hook
// ---------------------------------------------------------------------------

test('(extra) sender না থাকলে {ok:true, queued:true} — কখনো throw নয়; getReporterStats + setSockGetter', async () => {
    freshLedger();
    assert.equal(reporter.getReporterStats().hasSenders, false);
    const r = await reporter.report(errInput());
    assert.deepEqual(
        { ok: r.ok, queued: r.queued, queuedReason: r.queuedReason },
        { ok: true, queued: true, queuedReason: 'no-sender' }
    );
    assert.equal(typeof r.signature, 'string');
    assert.ok(r.signature.length > 0);
    const stats = reporter.getReporterStats();
    assert.equal(stats.queued, 1);
    assert.equal(stats.queueLength, 1);
    assert.equal(stats.ledgerEntries, 1);
    assert.equal(stats.ledgerPath, reporter.getLedgerPath());
    assert.ok(stats.ledgerPath.endsWith('data' + path.sep + 'maya_error_reports.json') || stats.ledgerPath.endsWith('maya_error_reports.json'));

    // setSockGetter হুক (U1-5..U1-7-এর wiring-এর জন্য)
    const fakeSock = { id: 'sock-1' };
    assert.equal(reporter.setSockGetter(() => fakeSock), true);
    assert.equal(reporter.getSock(), fakeSock);
    assert.equal(reporter.setSockGetter(null), true);
    assert.equal(reporter.getSock(), null);

    // ledger-ফাইলে এন্ট্রি আছে কি না
    const raw = JSON.parse(fs.readFileSync(reporter.getLedgerPath(), 'utf8'));
    assert.equal(raw.reports[0].signature, r.signature);
});

// ---------------------------------------------------------------------------

test('(extra) enabled=false হলে report() {ok:false, disabled:true} — কার্ড/queue/ledger কিছুই নয় (coordinator fix, U1-2)', async () => {
    freshLedger();
    const settings = require('../settings');
    const hadBlock = Object.prototype.hasOwnProperty.call(settings.maya, 'reporter');
    const prevBlock = settings.maya.reporter;
    try {
        settings.maya.reporter = { enabled: false };
        const { senders, cards, texts } = fakeSenders();
        reporter.setSenders(senders);
        const r = await reporter.report(errInput());
        assert.equal(r.ok, false);
        assert.equal(r.disabled, true);
        assert.equal(typeof r.signature, 'string');
        assert.equal(cards.length, 0, 'কোনো কার্ড যায় না');
        assert.equal(texts.length, 0, 'কোনো টেক্সট যায় না');
        const stats = reporter.getReporterStats();
        assert.equal(stats.queueLength, 0, 'queue-তে যায় না');
        assert.equal(stats.ledgerEntries, 0, 'ledger-এ লেখা হয় না');
        assert.equal(stats.sent, 0);
    } finally {
        if (hadBlock) settings.maya.reporter = prevBlock;
        else delete settings.maya.reporter;
        reporter.resetForTests();
    }
});

// ---------------------------------------------------------------------------

test('(U1-3) boundary recordFailure ×3 → ঠিক 1 auto-disable রিপোর্ট; count 1/2/4/5-এ আর কিছু নয়', async () => {
    freshLedger();
    const boundary = require('../lib/mayaErrorBoundary');
    boundary.resetForTests();
    const waitFor = async (pred, tries = 25) => {
        for (let i = 0; i < tries; i++) {
            if (pred()) return true;
            await new Promise((r) => setTimeout(r, 20));
        }
        return pred();
    };
    const err = new Error('boom-test-u13');
    boundary.recordFailure('u13-plugin', err);
    await waitFor(() => reporter.getReporterStats().queued >= 1, 5);
    assert.equal(reporter.getReporterStats().queued, 0, 'count 1-এ রিপোর্ট নয়');
    boundary.recordFailure('u13-plugin', err);
    await waitFor(() => reporter.getReporterStats().queued >= 1, 5);
    assert.equal(reporter.getReporterStats().queued, 0, 'count 2-এ রিপোর্ট নয়');
    boundary.recordFailure('u13-plugin', err);
    assert.equal(await waitFor(() => reporter.getReporterStats().queued >= 1), true, 'count 3-এ রিপোর্ট আসে');
    assert.equal(reporter.getReporterStats().queued, 1, 'count 3-এ ঠিক 1 রিপোর্ট');
    boundary.recordFailure('u13-plugin', err);
    boundary.recordFailure('u13-plugin', err);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(reporter.getReporterStats().queued, 1, 'count 4/5-এ আর রিপোর্ট নয়');
    // Listener-এর throw boundary-কে মারে না
    boundary.setFailureListener(() => { throw new Error('listener-boom'); });
    assert.equal(boundary.recordFailure('u13-other', err).count, 1);
    boundary.setFailureListener(null);
    boundary.resetForTests();
    assert.equal(reporter.connectBoundaryListener(), true, 'পুনঃসংযোগ idempotent');
});

// ---------------------------------------------------------------------------

test('(U1-4) profile-ভেদে সীমা: LITE 6/25/4, ULTRA 20/100; স্পষ্ট env থাকলে env-ই জেতে', () => {
    const mayaProfile = require('../lib/mayaProfile');
    const fake = (snap) => ({ getHardwareSnapshot: () => ({ ...snap }) });
    const savedEnv = {
        ERRREP_MAX_PER_HOUR: process.env.ERRREP_MAX_PER_HOUR,
        ERRREP_LEDGER_MAX: process.env.ERRREP_LEDGER_MAX,
        ERRREP_MAX_STACK_FRAMES: process.env.ERRREP_MAX_STACK_FRAMES
    };
    try {
        // LITE (512MB RAM)
        mayaProfile._setScannerForTests(fake({ ramTotalMb: 512, diskFreeMb: 100000, vcpu: 8 }));
        mayaProfile._clearCacheForTests();
        let cfg = reporter.getReporterConfig();
        assert.equal(cfg.maxReportsPerHour, 6, 'LITE 6/ঘণ্টা');
        assert.equal(cfg.ledgerMax, 25, 'LITE ledger 25');
        assert.equal(cfg.maxStackFrames, 4, 'LITE stack 4');
        // ULTRA (8GB RAM / 4 vCPU / big disk)
        mayaProfile._setScannerForTests(fake({ ramTotalMb: 8192, diskFreeMb: 20000, vcpu: 4 }));
        mayaProfile._clearCacheForTests();
        cfg = reporter.getReporterConfig();
        assert.equal(cfg.maxReportsPerHour, 20, 'ULTRA 20/ঘণ্টা');
        assert.equal(cfg.ledgerMax, 100, 'ULTRA ledger 100');
        assert.equal(cfg.maxStackFrames, 6, 'ULTRA stack ডিফল্ট 6 (বদলায় না)');
        // স্পষ্ট env থাকলে env-ই জেতে (LITE-এও)
        process.env.ERRREP_MAX_PER_HOUR = '10';
        process.env.ERRREP_LEDGER_MAX = '50';
        process.env.ERRREP_MAX_STACK_FRAMES = '6';
        mayaProfile._setScannerForTests(fake({ ramTotalMb: 512, diskFreeMb: 100000, vcpu: 8 }));
        mayaProfile._clearCacheForTests();
        cfg = reporter.getReporterConfig();
        assert.equal(cfg.maxReportsPerHour, 10, 'env override জেতে');
        assert.equal(cfg.ledgerMax, 50, 'env override জেতে');
        assert.equal(cfg.maxStackFrames, 6, 'env override জেতে');
        // settings-ব্লক থেকে ডিফল্ট মান আসে (U1-4)
        assert.equal(cfg.enabled, true, 'reporter enabled ডিফল্ট true');
        assert.equal(cfg.perSignatureCooldownMs, 900000, 'cooldown ডিফল্ট 15 মিনিট');
    } finally {
        for (const k of Object.keys(savedEnv)) {
            if (savedEnv[k] === undefined) delete process.env[k];
            else process.env[k] = savedEnv[k];
        }
        mayaProfile._setScannerForTests(undefined);
        mayaProfile._clearCacheForTests();
        reporter.resetForTests();
    }
});

// ---------------------------------------------------------------------------
// (12) U1-6 — flushQueue(): queue-তে থাকা কার্ড পাঠানো (reconnect-flush +
//     piggyback-এর ভিত্তি); senders দিয়ে সরাসরি, report() নয় (recursion নেই)
// ---------------------------------------------------------------------------

test('(12a) flush — sender ছাড়া 3টি queue-তে, fake sender-এ flushQueue → 3 sent + queue খালি', async () => {
    freshLedger(); // sender নেই — 3টি report queue-তে যায়
    for (let i = 0; i < 3; i++) {
        const r = await reporter.report(errInput({ file: 'commands/fl' + i + '.js', command: '.fl' + i, message: 'flush-basic-' + i }));
        assert.equal(r.queued, true);
        assert.equal(r.queuedReason, 'no-sender');
    }
    assert.equal(reporter.getReporterStats().queueLength, 3);
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    const res = await reporter.flushQueue();
    assert.equal(res.ok, true);
    assert.equal(res.flushed, 3, '3টি কার্ড flush হবে');
    assert.equal(res.stillQueued, 0, 'queue খালি হবে');
    assert.equal(res.dropped, 0, 'কিছু বাদ যাবে না');
    assert.equal(cards.length, 3, '3টি কার্ড sender-এ গেছে');
    assert.equal(reporter.getReporterStats().queueLength, 0);
    assert.equal(reporter.getReporterStats().sent, 3);
    // flush হওয়া এন্ট্রির ledger-status 'sent'
    const ledger = reporter.getLedgerForTests();
    assert.ok(ledger.reports.every((e) => e.status === 'sent'), 'flush-করা এন্ট্রি ledger-এ sent');
});

test('(12b) flush — hourly-cap-এ থামে, বাকি queue-তে থাকে (drop নয়)', async () => {
    freshLedger();
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    // ঘণ্টায় 8টি পাঠানো (burst-উইন্ডো এড়াতে প্রতি 3টির পরে ঘড়ি এগিয়ে)
    for (let i = 0; i < 8; i++) {
        if (i > 0 && i % 3 === 0) nowMs += 301000;
        const r = await reporter.report(errInput({ file: 'commands/f' + i + '.js', command: '.f' + i, message: 'flush-cap-' + i }));
        assert.equal(r.sent, true, (i + 1) + ' নম্বর যাবে');
    }
    assert.equal(cards.length, 8);
    // sender সরিয়ে 3টি queue-তে রাখা (ভিন্ন signature)
    reporter.setSenders({ sendCard: null, sendText: null });
    for (let i = 0; i < 3; i++) {
        const r = await reporter.report(errInput({ file: 'commands/fq' + i + '.js', command: '.fq' + i, message: 'flush-queued-' + i }));
        assert.equal(r.queued, true);
        assert.equal(r.queuedReason, 'no-sender');
    }
    assert.equal(reporter.getReporterStats().queueLength, 3);
    // sender ফিরিয়ে + burst-উইন্ডো রিসেট করে flush — ঘণ্টায় আর 2টিই যাবে
    reporter.setSenders(senders);
    nowMs += 301000;
    const res = await reporter.flushQueue();
    assert.equal(res.ok, true);
    assert.equal(res.flushed, 2, 'hourly-cap (10) পর্যন্ত 2টি flush হবে');
    assert.equal(res.stillQueued, 1, '3য়টি queue-তে থাকবে');
    assert.equal(cards.length, 10, 'ঘণ্টায় মোট 10টি কার্ড');
    assert.equal(reporter.getReporterStats().queueLength, 1);
    assert.equal(reporter.getReporterStats().sent, 10);
});

test('(12c) flush — sender throw করলেও throw নয়; বাকি queue-তে থাকে', async () => {
    freshLedger();
    for (let i = 0; i < 2; i++) {
        const r = await reporter.report(errInput({ file: 'commands/ft' + i + '.js', command: '.ft' + i, message: 'flush-throw-' + i }));
        assert.equal(r.queued, true);
    }
    // sender নেই — flush no-op, throw নয়
    const res0 = await reporter.flushQueue();
    assert.equal(res0.flushed, 0);
    assert.equal(res0.stillQueued, 2);
    // দুটো sender-ই throw — flush throw নয়, কিছুই পাঠায় না
    reporter.setSenders({
        sendCard: async () => { throw new Error('card down'); },
        sendText: async () => { throw new Error('text down'); }
    });
    await assert.doesNotReject(reporter.flushQueue());
    const res = await reporter.flushQueue();
    assert.equal(res.flushed, 0, 'ভাঙা sender-এ কিছুই flush হবে না');
    assert.equal(res.stillQueued, 2, 'দুটোই queue-তে থাকবে');
    assert.equal(reporter.getReporterStats().queueLength, 2);
    await reporter.flushQueue(); // সরাসরি await-ও নিরাপদ (throw নয়)
});

test('(12d) piggyback — সফল report()-এর পর queue-তে থাকা কার্ড নিজে flush হয়', async () => {
    freshLedger();
    // 1টি queue-তে রাখা (sender নেই)
    const q = await reporter.report(errInput({ file: 'commands/pb0.js', command: '.pb0', message: 'piggyback-queued' }));
    assert.equal(q.queued, true);
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    // নতুন রিপোর্ট সফলভাবে যায় — তার piggyback-এ queue-র কার্ডটিও যাবে
    const r = await reporter.report(errInput({ file: 'commands/pb1.js', command: '.pb1', message: 'piggyback-live' }));
    assert.equal(r.sent, true);
    // piggyback fire-and-forget — কয়েক macrotask অপেক্ষা
    for (let i = 0; i < 10; i++) await new Promise((res) => setTimeout(res, 0));
    assert.equal(cards.length, 2, 'live কার্ড + piggyback-এ flush হওয়া কার্ড');
    assert.equal(reporter.getReporterStats().queueLength, 0, 'queue খালি');
    assert.ok(cards.some((c) => c.card.includes('piggyback-queued')), 'queue-র কার্ডটিই flush হয়েছে');
});

test('(12f) piggyback — send-চলাকালীন reentrant-queue হওয়া কার্ড ওই চক্রে যায় না, পরের report-এ যায়', async () => {
    freshLedger();
    const cards = [];
    let innerPromise = null;
    let innerFired = false;
    reporter.setSenders({
        sendCard: async (card) => {
            cards.push(card);
            // শুধু প্রথম send-এই ভেতর থেকে আরেকটি report() (reentrant)
            if (!innerFired) {
                innerFired = true;
                innerPromise = reporter.report(errInput({ message: 'inner boom', file: 'lib/inner.js', function: 'tick', command: '' }));
            }
        },
        sendText: async () => { throw new Error('text should not be called'); }
    });
    const outer = await reporter.report(errInput());
    assert.equal(outer.sent, true);
    const inner = await innerPromise;
    assert.equal(inner.reentrant, true);
    assert.equal(inner.queued, true);
    for (let i = 0; i < 10; i++) await new Promise((res) => setTimeout(res, 0));
    assert.equal(cards.length, 1, 'piggyback ওই চক্রে inner-কার্ড পাঠায় না (U1-2 চুক্তি (6b))');
    assert.equal(reporter.getReporterStats().queueLength, 1);
    // পরের report-চেষ্টায় piggyback-এ inner-কার্ডটি যায়
    const next = await reporter.report(errInput({ file: 'commands/pb2.js', command: '.pb2', message: 'piggyback-next' }));
    assert.equal(next.sent, true);
    for (let i = 0; i < 10; i++) await new Promise((res) => setTimeout(res, 0));
    assert.equal(cards.length, 3, 'পরের report + piggyback-এ queue-র কার্ড');
    assert.equal(reporter.getReporterStats().queueLength, 0);
});

test('(12e) flush — enabled=false হলে {ok:false, disabled:true}; queue ছোঁয়া হয় না', async () => {
    freshLedger();
    const r0 = await reporter.report(errInput({ file: 'commands/fd0.js', command: '.fd0', message: 'flush-disabled-queued' }));
    assert.equal(r0.queued, true);
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    const settings = require('../settings');
    const hadBlock = Object.prototype.hasOwnProperty.call(settings.maya, 'reporter');
    const prevBlock = settings.maya.reporter;
    try {
        settings.maya.reporter = { enabled: false };
        const res = await reporter.flushQueue();
        assert.equal(res.ok, false);
        assert.equal(res.disabled, true);
        assert.equal(res.flushed, 0);
        assert.equal(res.stillQueued, 1, 'queue ছোঁয়া হয় না');
        assert.equal(cards.length, 0, 'কোনো কার্ড যায় না');
    } finally {
        if (hadBlock) settings.maya.reporter = prevBlock;
        else delete settings.maya.reporter;
        reporter.resetForTests();
    }
});

// ---------------------------------------------------------------------------
// (13) U1-7 — send-loop fault-injection: heartbeat-flush (W8) কখনো লুপ
//     করতে পারে না — flush চলাকালীন দ্বিতীয় flush {busy:true} ফেরত দেয়,
//     ডুপ্লিকেট send হয় না; ভাঙা sender-এও queue অক্ষত + throw নয়।
//     + W3 /health reporter-ফিল্ড projection: শুধু safe aggregate।
// ---------------------------------------------------------------------------

test('(13a) send-loop — flush চলাকালীন দ্বিতীয় flushQueue() → {busy:true}, ডুপ্লিকেট send নয়', async () => {
    freshLedger();
    // 2টি এন্ট্রি queue-তে (sender নেই)
    for (let i = 0; i < 2; i++) {
        const r = await reporter.report(errInput({ file: 'commands/loop' + i + '.js', command: '.loop' + i, message: 'loop-busy-' + i }));
        assert.equal(r.queued, true);
    }
    assert.equal(reporter.getReporterStats().queueLength, 2);
    // গেটেড sender: প্রথম flush-এর send গেট না খোলা পর্যন্ত ঝুলে থাকে
    const cards = [];
    let releaseGate = null;
    const gate = new Promise((res) => { releaseGate = res; });
    reporter.setSenders({
        sendCard: async (card) => { await gate; cards.push(card); },
        sendText: async (card) => { await gate; cards.push(card); }
    });
    const p1 = reporter.flushQueue(); // প্রথম flush শুরু (await নয়)
    // কয়েক macrotask — _sending=true নিশ্চিত (প্রথম send গেটে আটকে আছে)
    for (let i = 0; i < 5; i++) await new Promise((res) => setTimeout(res, 0));
    const busy = await reporter.flushQueue();
    assert.equal(busy.busy, true, 'চলমান flush-এ দ্বিতীয় flush {busy:true} দেবে');
    assert.equal(busy.flushed, 0, 'busy-অবস্থায় কিছু flush হবে না');
    assert.equal(busy.stillQueued, 2, 'busy-অবস্থায় queue ছোঁয়া হবে না');
    assert.equal(cards.length, 0, 'গেট বন্ধ থাকায় এখনো কোনো কার্ড যায়নি');
    // গেট খুলে প্রথম flush শেষ করা — ঠিক 2টি কার্ড, ডুপ্লিকেট নয়
    releaseGate();
    const done = await p1;
    assert.equal(done.ok, true);
    assert.equal(done.flushed, 2, 'প্রথম flush 2টি পাঠাবে');
    assert.equal(done.stillQueued, 0, 'queue খালি হবে');
    assert.equal(cards.length, 2, 'ঠিক 2টি কার্ড — দ্বিতীয় flush ডুপ্লিকেট পাঠায়নি');
    assert.equal(reporter.getReporterStats().queueLength, 0);
    assert.equal(reporter.getReporterStats().sent, 2);
});

test('(13b) send-loop — sync-throw sender-এও flushQueue() throw নয়; queue অক্ষত থাকে', async () => {
    freshLedger();
    for (let i = 0; i < 2; i++) {
        const r = await reporter.report(errInput({ file: 'commands/st' + i + '.js', command: '.st' + i, message: 'sync-throw-' + i }));
        assert.equal(r.queued, true);
    }
    // দুটো sender-ই promise ফেরতের আগেই synchronously throw করে
    reporter.setSenders({
        sendCard: () => { throw new Error('sync card down'); },
        sendText: () => { throw new Error('sync text down'); }
    });
    await assert.doesNotReject(reporter.flushQueue());
    const res = await reporter.flushQueue();
    assert.equal(res.ok, true, 'sync-throw-এও flush {ok:true} (ব্যর্থ send = থামা, throw নয়)');
    assert.equal(res.flushed, 0, 'ভাঙা sender-এ কিছুই flush হবে না');
    assert.equal(res.stillQueued, 2, 'দুটোই queue-তে থাকবে');
    assert.equal(reporter.getReporterStats().queueLength, 2);
    // sender ঠিক হলে একই queue পরে flush হয় — কিছুই হারায়নি
    const { senders, cards } = fakeSenders();
    reporter.setSenders(senders);
    const res2 = await reporter.flushQueue();
    assert.equal(res2.flushed, 2, 'sender ঠিক হলে 2টিই flush হবে');
    assert.equal(cards.length, 2);
    assert.equal(reporter.getReporterStats().queueLength, 0);
});

test('(13c) W3 /health reporter-ফিল্ড — শুধু safe aggregate; ledgerPath/signatures/raw-text কখনো নয়', async () => {
    freshLedger();
    // 1 sent + 1 queued অবস্থা বানানো
    const { senders } = fakeSenders();
    reporter.setSenders(senders);
    const r1 = await reporter.report(errInput({ file: 'commands/h0.js', command: '.h0', message: 'health-sent' }));
    assert.equal(r1.sent, true);
    reporter.setSenders({ sendCard: null, sendText: null });
    const r2 = await reporter.report(errInput({ file: 'commands/h1.js', command: '.h1', message: 'health-queued' }));
    assert.equal(r2.queued, true);
    const rs = reporter.getReporterStats();
    // index.js-এর /health-হ্যান্ডলারে বসা projection-এর ঠিক একই আকৃতি
    // (শুধু reporter require + mock — index.js বুট করা হয় না)।
    const field = {
        sent: rs.sent,
        queued: rs.queued,
        deduped: rs.deduped,
        dropped: rs.dropped,
        summaries: rs.summaries,
        queueLength: rs.queueLength,
        ledgerEntries: rs.ledgerEntries,
        hasSenders: Boolean(rs.hasSenders)
    };
    assert.deepEqual(
        Object.keys(field).sort(),
        ['deduped', 'dropped', 'hasSenders', 'ledgerEntries', 'queueLength', 'queued', 'sent', 'summaries'],
        'ফিল্ডে ঠিক এই 8টি safe কী-ই থাকবে'
    );
    assert.equal(field.sent, 1);
    assert.equal(field.queueLength, 1);
    assert.equal(field.ledgerEntries, 2);
    for (const k of ['sent', 'queued', 'deduped', 'dropped', 'summaries', 'queueLength', 'ledgerEntries']) {
        assert.equal(typeof field[k], 'number', k + ' সংখ্যা নয়');
    }
    assert.equal(typeof field.hasSenders, 'boolean');
    const raw = JSON.stringify(field);
    assert.ok(!raw.includes('ledgerPath'), 'ফিল্ডে ledgerPath থাকা চলবে না');
    assert.ok(!raw.includes('signatures'), 'ফিল্ডে per-signature state থাকা চলবে না');
    assert.ok(!raw.includes('droppedCounts'), 'ফিল্ডে droppedCounts থাকা চলবে না');
    assert.ok(!raw.includes('health-sent') && !raw.includes('health-queued'), 'ফিল্ডে raw error-text থাকা চলবে না');
});
