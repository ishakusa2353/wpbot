'use strict';
/**
 * Maya U2-F5b — P1 hub migration regression (plan §3.3 F5-সংশোধন + §3.4 (4)).
 *   main.js handleOwnerDashboard (.dash) + lib/sessionManager.js
 *   formatSessionsReport/sendSessionsDashboard (.bots) — formatter-এ।
 *
 *   প্ল্যান-দাবি সংশোধন (আসল কোডে যাচাই করা, HEAD 385be98):
 *   - commands/dash.js নেই — `.dash` = main.js:1634 handleOwnerDashboard
 *     (protected ফাইল, হাতে-বানানো theme-body, buildInfoFrame নয়)।
 *   - commands/bots.js নেই — `.bots` = lib/sessionManager.js:1815
 *     sendSessionsDashboard + :1756 formatSessionsReport (protected ফাইল,
 *     হাতে-বানানো theme-লাইন)। দুটোই F5-তে বাইরে ছিল — এই F5b-ধাপেই আসে।
 *
 *   ডিজাইন-সিদ্ধান্ত (আসল কোডে মাপা):
 *   - .dash ON: fmt.card (7 সারি ≤ 12 — fold হয় না); 5 সারি kvRow
 *     (মান সব ≤38 raw-অক্ষর); প্রোফাইল-সারি ও মডিউল-সারি raw — মান
 *     38 raw-অক্ষর ছাড়ায় (kvRow raw-দৈর্ঘ্যে কাটে, backtick/marker-সহ
 *     গোনে — কাটা পড়ে Sub/Grp/Store ও Runs তথ্য হারাত)। OFF: legacy।
 *   - .bots ON: fmt.header() + raw সারি (F4-alive-প্যাটার্ন) — card() নয়:
 *     সেশন-সারি 15 পর্যন্ত যায় (1 primary + 14 sub), 12-সীমা ছাড়ায়
 *     ("+আরও Nটি"-তে লাইভ সেশন লুকাত); kvRow-ও নয়: tele-স্ট্রিং
 *     38-অক্ষর ছাড়ায় (কাটা পড়লে লাইভ টেলিমেট্রি হারাত)। OFF: legacy।
 *   - নোট (F4 wart): formatter-এর eye-comfort নিয়মে VS16 (U+FE0F) মুছে
 *     যায় — .dash ON-এ '🖥️'/'⏱️'/'👁️' → '🖥'/'⏱'/'👁' হয়; সংখ্যা/
 *     শব্দ অক্ষত থাকে। .bots-এর সারি raw বলে VS16 অক্ষত থাকে।
 *
 *   - Builder-স্তর: OFF-আউটপুট == legacy (byte-identical, golden strictEqual)।
 *   - Handler-স্তর (.bots): fake sock (relayMessage নেই →
 *     sendInteractiveCard-এর plain-text fallback-পথ) দিয়ে ON/OFF দুই
 *     মোডেই চালানো হয়। .dash-এর handler main.js-এর ভেতরে (exported নয়)
 *     বলে builder-স্তরেই কভার করা হয় — handleMessages দিয়ে চালানো
 *     ভারী/ভঙ্গুর হতো।
 *   - Live WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 *
 * Run: node tests/F5b_migration_hub.test.js (exit 0 = all pass)
 */
// myfunc.js-এর fs.watchFile hot-reload (event loop ধরে রাখে) CI-সিগন্যালে
// বন্ধ হয় (lib/myfunc.js:387-398) — sessionManager/main require-এর আগেই
// সেট করা (CI-রানারেই এই সিগন্যাল থাকে)।
process.env.CI = 'true';
delete process.env.MAYA_FMT_ENABLED; // settings-ব্লকই সত্যের উৎস হোক

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const settings = require('../settings');
const main = require('../main');
const sm = require('../lib/sessionManager');
const { toSmallCaps, buildProgressBar, getActiveTheme } = require('../lib/buttonEngine');

const DIVIDER = '━'.repeat(24);
const TH = getActiveTheme();
const BOT_NAME = settings.botName || 'PRIME MONIR';

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}

// getScannerRamMb()-এর mirror (lib/sessionManager.js:72-এর মতোই) —
// টেস্টে gauge-এর expected-মান বানাতে লাগে (একই লাইভ মান পড়া হয়)।
function testScannerRamMb() {
    try {
        const hw = require('../lib/hardwareScanner');
        const v = hw?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    try {
        const so = require('../lib/systemOptimizer');
        const eff = so?.getEffectiveRamLimits?.();
        if (Number.isFinite(eff?.containerLimitMb) && eff.containerLimitMb > 0) return eff.containerLimitMb;
    } catch {}
    return 0;
}

const DASH_VALUES = {
    th: TH,
    toSC: toSmallCaps,
    botName: BOT_NAME,
    rssMb: 123,
    container: 4096,
    ramPct: 3,
    vcpuLabel: '2vCPU',
    diskFreeLabel: '1234MB',
    profile: 'STANDARD',
    subCap: 14,
    grpCap: 8,
    storeCap: 1000,
    apiMode: 'MAYA',
    theme: 'CYBER',
    takeover: 'OFF',
    autoLink: 'ON',
    vvReady: 3,
    vvTotal: 5,
    vvMb: 12,
    vvAuto: 'ON',
    cmdCount: 117,
    pluginCount: 3,
    totalRuns: 42
};

// fake সেশন-state (connectedAt/pausedAt 0 → formatUptimeShort '—' দেয় —
// সময়-নির্ভর নয়, তাই strictEqual নিরাপদ)।
const FAKE_PRIMARY = { phone: '8801869332798', sock: {}, isRoot: true, connectedAt: 0 };
function fakeSubs() {
    return new Map([
        ['8801712345678', { phone: '8801712345678', status: 'open', connectedAt: 0, msgsIn: 12, msgsOut: 5, seenIds: new Set([1, 2, 3]), retries: 0, conflicts: 0, reconnectsInWindow: 0 }],
        ['8801812345678', { phone: '8801812345678', status: 'paused', pausedReason: 'network', pausedAt: 0, msgsIn: 1, msgsOut: 0 }],
        ['8801912345678', { phone: '8801912345678', status: 'pairing' }],
        ['8801869332798', { phone: '8801869332798', status: 'closed' }]
    ]);
}
const FAKE_LINES = [
    '`1.` 🟢 `+8801869332798` *[Primary • Tier-0 Root]* (—)',
    '`2.` 🟢 `+8801712345678` *[Sub • Tier-1 Owner]* (uptime — | in/out 12/5 | cache 0 keys | seen 3 | disk 0KB | retry 0/6 conflict 0/4 recon 0)',
    '`3.` ⏸️ `+8801812345678` *[Sub • Tier-1 Owner]* (paused (network • —) | in/out 1/0 | cache 0 keys | seen 0 | disk 0KB | retry 0/6 conflict 0/4 recon 0)',
    '`4.` 🔑 `+8801912345678` *[Sub • Tier-1 Owner]* (pairing | in/out 0/0 | cache 0 keys | seen 0 | disk 0KB | retry 0/6 conflict 0/4 recon 0)',
    '`5.` 🟡 `+8801869332798` *[Sub • Tier-0 Root]* (closed | in/out 0/0 | cache 0 keys | seen 0 | disk 0KB | retry 0/6 conflict 0/4 recon 0)'
];

test('kill-switch: settings টগল করলে দুই formatterEnabled() বদলায়', () => {
    setFormatter(true);
    assert.equal(main.formatterEnabled(), true);
    assert.equal(sm.formatterEnabled(), true);
    setFormatter(false);
    assert.equal(main.formatterEnabled(), false);
    assert.equal(sm.formatterEnabled(), false);
    setFormatter(true);
});

test('dash builder OFF: legacy theme-body-এর byte-identical (golden)', () => {
    setFormatter(false);
    const expected = [
        `${TH.topLeft} 👑 *${toSmallCaps(BOT_NAME)} • OWNER DASHBOARD*`,
        `${TH.side} 🐏 *RAM:* \`123/4096MB\` • 3%`,
        `${TH.side} 🖥️ *CPU/ডিস্ক:* \`2vCPU\` | *ফ্রি:* \`1234MB\``,
        `${TH.side} 🖥️ *প্রোফাইল:* \`STANDARD\` (Sub: \`14\` • Grp: \`8\` • Store: \`1000\`)`,
        `${TH.side} ⚡ *ইঞ্জিন:* \`MAYA\` | *থিম:* \`CYBER\``,
        `${TH.side} ⏱️ *টেকওভার:* \`OFF\` | *AutoLink:* \`ON\``,
        `${TH.side} 👁️ *VV ভল্ট:* \`3/5 ডিস্ক\` (\`12MB\` | Auto: \`ON\`)`,
        `${TH.side} 🧩 *মডিউল:* \`117 Cmds\` • \`3 Plugins\` | *Runs:* \`42\``,
        TH.bot
    ].join('\n');
    assert.equal(main.buildOwnerDashboardBody(DASH_VALUES), expected);
    setFormatter(true);
});

test('dash builder ON: formatter-কার্ড — 7 সারির সবকটাই থাকে, fold নয়', () => {
    setFormatter(true);
    const out = main.buildOwnerDashboardBody(DASH_VALUES);
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    assert.ok(!out.includes('│'), 'থিম-side থাকবে না');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(out.includes('123/4096MB'), 'RAM মান থাকে');
    assert.ok(out.includes('2vCPU'), 'CPU মান থাকে');
    assert.ok(out.includes('1234MB'), 'ফ্রি-ডিস্ক মান থাকে');
    // প্রোফাইল-সারি raw — 38-অক্ষরে কাটা পড়েনি (সব cap থাকে)।
    assert.ok(out.includes('`STANDARD` (Sub: `14` • Grp: `8` • Store: `1000`)'), 'প্রোফাইল caps অক্ষত');
    assert.ok(out.includes('MAYA'), 'ইঞ্জিন মান থাকে');
    assert.ok(out.includes('CYBER'), 'থিম মান থাকে');
    assert.ok(out.includes('3/5 ডিস্ক'), 'VV মান থাকে');
    assert.ok(out.includes('117 Cmds'), 'মডিউল মান থাকে');
    assert.ok(out.includes('`42`'), 'Runs (শেষের সারি) থাকে');
});

test('dash builder ON: VS16 wart — 🖥️/⏱️/👁️-এর FE0F বাদ যায়, তথ্য থাকে', () => {
    setFormatter(true);
    const out = main.buildOwnerDashboardBody(DASH_VALUES);
    // VS16 ছাড়া আইকন — শুধু code-point escape-এ লেখা (টাইপিং-অস্পষ্টতা নেই)।
    assert.ok(out.includes('\u{1F5A5} *প্রোফাইল:*'), 'প্রোফাইল-সারির আইকন থাকে (VS16 ছাড়া)');
    assert.ok(out.includes('*\u23F1 টেকওভার:*'), 'টেকওভার-সারি থাকে');
    assert.ok(out.includes('*\u{1F441} VV ভল্ট:*'), 'VV-সারি থাকে');
    assert.ok(out.includes('`STANDARD`'), 'VS16 গেলেও মান অক্ষত');
});

test('bots session-lines: fake primary + 4 sub — exact সারি (আইকন/টেলিমেট্রি)', () => {
    assert.deepEqual(sm.buildHubSessionLines(FAKE_PRIMARY, fakeSubs()), FAKE_LINES);
    assert.deepEqual(
        sm.buildHubSessionLines({ phone: '' }, new Map()),
        ['📭 কোনো সক্রিয় সেশন নেই।']
    );
});

test('bots session-lines: 14 sub + primary = 15 সারি, কোনো fold নয়', () => {
    const subs = new Map();
    for (let i = 0; i < 14; i++) {
        const phone = '88017000000' + String(10 + i);
        subs.set(phone, { phone, status: 'pairing' });
    }
    const lines = sm.buildHubSessionLines(FAKE_PRIMARY, subs);
    assert.equal(lines.length, 15, 'card()-এর 12-সীমায় fold হতো — এখানে হয় না');
    assert.ok(!lines.join('\n').includes('+আরও'), 'কোনো সেশন লুকানো হয়নি');
    for (let i = 0; i < 14; i++) {
        assert.ok(lines.join('\n').includes('88017000000' + (10 + i)), 'sub সারি থাকবে: ' + i);
    }
});

test('bots report OFF: লাইভ খালি-state-এ legacy-এর byte-identical (golden)', () => {
    // লাইভ state খালি আছে কি না নিশ্চিত করা (আগের টেস্টের primary থাকলে সাফ)।
    sm.registerPrimarySession(null, { phone: '' });
    const detail = sm.getMaxSessionsLimitDetail();
    const capNames = { ram: 'RAM', cpu: 'CPU', disk: 'ডিস্ক', upper: 'MAX_SESSIONS' };
    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const totalRamMb = testScannerRamMb();
    const gauge = totalRamMb > 0
        ? buildProgressBar(rssMb, totalRamMb, 8)
        : `${rssMb}/${totalRamMb || '?'}MB`;
    setFormatter(false);
    const expected = [
        `${TH.topLeft} 🌐 *${toSmallCaps(`${BOT_NAME} • MULTI-SESSION HUB`)}*`,
        `${TH.side} 📭 কোনো সক্রিয় সেশন নেই।`,
        `${TH.side} ${TH.bullet} *ক্যাপাসিটি:* \`0/${detail.limit}\` (RAM ${detail.ramCap} • CPU ${detail.cpuCap} • ডিস্ক ${detail.diskCap} • cap ${detail.upperCap} • বাঁধছে: ${capNames[detail.bindingCap] || detail.bindingCap})`,
        `${TH.side} ${TH.bullet} *RAM:* \`${rssMb} MB\` \`${gauge}\``,
        `${TH.side} ${TH.bullet} *RAM share (proxy, আনুমানিক):* প্রতি সেশনের RAM MB-তে মাপা যায় না (shared প্রসেস) — in/out + cache + seen শুধু লোডের প্রক্সি।`,
        TH.bot,
        `💡 *যোগ:* \`.addbot 017XXXXXXXX\` | *বাদ:* \`.delbot 017XXXXXXXX\` | *রিস্টার্ট:* \`.delbot restart 017XXXXXXXX\``
    ].join('\n');
    const actual = sm.formatSessionsReport();
    // RAM-লাইন volatile — golden বাম্প করা নয়: expected বানাতে test নিজে
    // process.memoryUsage().rss পড়ে, আর formatSessionsReport() ভেতরে
    // getRssMb() আরেকবার পড়ে। দুই রিডের মাঝে allocation/GC হলে মান
    // 1–2 MB সরে যায় (CI: expected 152 / actual 153; লোকালে একই
    // কমিটে 149 বনাম 151-ও দেখা গেছে) — B10-এর লিক নয়, মাপার দৌড়।
    // তাই RAM-লাইনটা placeholder করে বাকি কার্ড byte-identical যাচাই
    // করা হয়; RAM-লাইনের আকৃতি + মান আলাদা করে নিচে যাচাই করা হয়।
    const normalizeRamLine = (s) => s.replace(/^.*\*RAM:\* `[^`]*` `[^`]*`.*$/m, '<RAM-LINE>');
    assert.equal(normalizeRamLine(actual), normalizeRamLine(expected));
    const ramLine = actual.split('\n').find((l) => l.includes('*RAM:*'));
    assert.ok(ramLine, 'RAM-লাইন থাকবে');
    const ramParts = ramLine.match(/\*RAM:\* `(\d+) MB` `\[([^\]]+)\] (\d+)%`/);
    assert.ok(ramParts, 'RAM-লাইনের আকৃতি ঠিক থাকবে: ' + ramLine);
    const actualMb = Number(ramParts[1]);
    assert.ok(Number.isFinite(actualMb) && actualMb > 0, 'RAM MB ধনাত্মক সংখ্যা');
    assert.equal([...ramParts[2]].length, 8, 'gauge 8 ঘরের হবে');
    assert.ok([...ramParts[2]].every((c) => c === TH.barFull || c === TH.barEmpty), 'gauge-এর ঘর থিমের bar-অক্ষর হবে');
    const ramPct = Number(ramParts[3]);
    assert.ok(ramPct >= 0 && ramPct <= 100, 'gauge শতাংশ 0–100');
    if (totalRamMb > 0) assert.ok(actualMb <= totalRamMb, 'RAM MB মোট RAM-এর ভেতরে');
    setFormatter(true);
});

test('bots report ON: header + raw সারি — সব তথ্য অক্ষত, fold নয়', () => {
    sm.registerPrimarySession(null, { phone: '' });
    setFormatter(true);
    const out = sm.formatSessionsReport();
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    assert.ok(!out.includes('│'), 'থিম-side থাকবে না');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(out.includes('📭 কোনো সক্রিয় সেশন নেই।'), 'খালি-সারি থাকে');
    assert.ok(out.includes('*ক্যাপাসিটি:*'), 'ক্যাপাসিটি-সারি থাকে');
    assert.ok(out.includes('*RAM:*'), 'RAM-সারি থাকে');
    assert.ok(out.includes('RAM share (proxy, আনুমানিক)'), 'প্রক্সি-নোট (পুরো বাক্য) থাকে');
    assert.ok(out.includes('.addbot 017XXXXXXXX'), 'টিপস-লাইন থাকে');
});

test('bots report ON/OFF: সেশন-সারি শুধু থিম-প্রিফিক্সটুকুই বদলায়', () => {
    sm.registerPrimarySession({}, { phone: '8801869332798', isRoot: true });
    try {
        setFormatter(false);
        const off = sm.formatSessionsReport();
        setFormatter(true);
        const on = sm.formatSessionsReport();
        const offLines = off.split('\n');
        const onLines = on.split('\n');
        // OFF-এর সেশন-লাইন = '│ ' + ON-এর সেশন-লাইন (একই বিষয়বস্তু)।
        const offSession = offLines.find((l) => l.includes('+8801869332798'));
        const onSession = onLines.find((l) => l.includes('+8801869332798'));
        assert.ok(offSession && onSession, 'দুই পথেই primary-সারি থাকে');
        assert.equal(offSession, `${TH.side} ${onSession}`);
        assert.ok(onSession.includes('[Primary • Tier-0 Root]'), 'রোল-ট্যাগ থাকে');
        assert.ok(onSession.includes('🟢'), 'লাইভ-আইকন থাকে');
        assert.ok(off.includes('`1/'), 'ক্যাপাসিটি totalNow=1 (OFF)');
        assert.ok(on.includes('`1/'), 'ক্যাপাসিটি totalNow=1 (ON)');
    } finally {
        sm.registerPrimarySession(null, { phone: '' });
        setFormatter(true);
    }
});

// --- handler-স্তর (.bots): fake sock (relayMessage নেই → fallback-পথ) ---
function fakeSock(captured) {
    return {
        sendMessage: async (_chatId, payload) => {
            captured.push(payload.text || payload.caption || '');
            return { key: { id: 'fake-' + captured.length } };
        }
    };
}
const FAKE_MSG = { key: { remoteJid: '123@s.whatsapp.net', id: 'm1' }, pushName: 'Test*User' };

test('handler bots ON+OFF: throw নয়, হাব-কার্ড পৌঁছায়', async () => {
    sm.registerPrimarySession(null, { phone: '' });
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        const sock = fakeSock(captured);
        await sm.sendSessionsDashboard(sock, '123@s.whatsapp.net', FAKE_MSG);
        const all = captured.join('\n');
        assert.ok(all.length > 0, 'মেসেজ পৌঁছায়');
        assert.ok(all.includes('ক্যাপাসিটি'), 'ক্যাপাসিটি-সারি থাকে');
        assert.ok(all.includes('.addbot 017XXXXXXXX'), 'টিপস-লাইন থাকে');
        if (on) {
            assert.ok(all.includes(DIVIDER), 'ON-এ formatter divider');
            assert.ok(!all.includes('╭─◈'), 'ON-এ থিম-ফ্রেম থাকবে না');
        } else {
            assert.ok(all.includes('╭─◈'), 'OFF-এ থিম-ফ্রেম');
            assert.ok(!all.includes(DIVIDER), 'OFF-এ formatter divider নেই');
        }
    }
    setFormatter(true);
});

test('source-confinement: formatter-ওয়্যারিং শুধু দুই কার্ড-বিল্ডারে', () => {
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const smSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    assert.equal(
        (mainSrc.match(/safeRequire\('\.\/lib\/mayaFormatter'/g) || []).length,
        1, 'main.js-এ formatter require ঠিক 1টি'
    );
    assert.equal((mainSrc.match(/function buildOwnerDashboardBody\(/g) || []).length, 1);
    assert.equal((mainSrc.match(/buildOwnerDashboardBody\(\{/g) || []).length, 1, 'handleOwnerDashboard-ই বিল্ডার ডাকে');
    assert.equal(
        (smSrc.match(/require\('\.\/mayaFormatter'\)/g) || []).length,
        1, 'sessionManager.js-এ formatter require ঠিক 1টি'
    );
    assert.equal((smSrc.match(/function buildHubSessionLines\(/g) || []).length, 1);
    assert.ok(
        smSrc.includes('const report = formatSessionsReport();'),
        'sendSessionsDashboard-এর wiring অপরিবর্তিত (report = formatSessionsReport())'
    );
    assert.ok(!/commands\/dash\.js|commands\/bots\.js/.test(mainSrc + smSrc), 'ভুল ফাইলনামের কোনো reference নেই');
});
