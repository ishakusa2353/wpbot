// Screenshot Fix Round — Issues G (menu polish) + K (menu typography/layout).
// Premium renderer + section-boundary Read More + duplications removed +
// live Info card + single footer. Includes a stubbed helpCommand
// integration test (sendInteractiveCard is stubbed BEFORE help.js is
// required, so help.js destructures the stub).
// node:test: `CI=true node --test tests/menu-polish-typography.test.js`
// v5.0 — zero-backtick format (`*NN*` badge), 18-char section dividers,
// 26cp desc cap, 22cp command-slot cap, 21 sections (9 curated + 12
// dynamic sub-sections) with unique icons + count badges, live counts
// re-derived (80 static + 270 dynamic = 350 rows; v8.0 U13: .sgit যোগ;
// AINCRAD APEX payload 94: +2 static রো, dynamic 268→270, .grules সহ;
// stream 7: v5.0 22cp স্লট-ফিক্সে ২ রো ভাগ হয়ে ৪ রো → static 78→80)।
'use strict';

const assert = require('node:assert');
const test = require('node:test');

const buttonEngine = require('../lib/buttonEngine');
const formatter = require('../lib/mayaFormatter');
const settings = require('../settings');

// Formatter ON for the whole file (the G+K polish targets the live path;
// the OFF legacy frame is covered by the existing F4 tests).
settings.maya = settings.maya || {};
settings.maya.formatter = settings.maya.formatter || {};
settings.maya.formatter.enabled = true;

// --- stub the card sender BEFORE help.js loads -------------------------------
const captured = [];
buttonEngine.sendInteractiveCard = async (sock, chatId, opts) => {
    captured.push(opts);
    return { key: { id: 'stub-msg-' + captured.length } };
};
const help = require('../commands/help');

// v5.0 — point the persistent menu map at a scratch file so the suite
// never writes into the repo's data/ directory.
const path = require('node:path');
const os = require('node:os');
help.setMenuMapStorePathForTests(path.join(os.tmpdir(), 'v5-menu-polish-' + process.pid + '.json'));
help.resetMenuMapForTests();

const BOT_JID = '8801869332798@s.whatsapp.net';
const fakeSock = {
    user: { id: BOT_JID },
    sendMessage: async () => ({ key: { id: 'fallback-msg' } })
};
function fakeMessage(text, pushName = 'Prime Test') {
    return {
        pushName,
        key: { remoteJid: '123@s.whatsapp.net', id: 'in-msg-1', fromMe: false },
        message: { conversation: text }
    };
}

// --- K: bold-serif headings ---------------------------------------------------

test('K/font: toBoldSerif maps Latin/digits, passes Bengali/emoji through', () => {
    assert.equal(buttonEngine.toBoldSerif('FULL INDEX'), '𝐅𝐔𝐋𝐋 𝐈𝐍𝐃𝐄𝐗');
    assert.equal(buttonEngine.toBoldSerif('abc 123'), '𝐚𝐛𝐜 𝟏𝟐𝟑');
    assert.equal(buttonEngine.toBoldSerif('মায়া'), 'মায়া');
    assert.equal(buttonEngine.toBoldSerif('⚡ PRO'), '⚡ 𝐏𝐑𝐎');
    assert.equal(buttonEngine.toBoldSerif(''), '');
});

test('K/section: premium section is divider-boxed, bold-serif title, numbered', () => {
    const sec = buttonEngine.buildPremiumMenuSection('⚡ PRO SHORTKEYS', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' },
        { cmd: 'apk', desc: 'কমান্ড: apk' },
        { cmd: 'uptime', desc: '' }
    ], 1, '.');
    const lines = sec.text.split('\n');
    const div = '━'.repeat(18);
    assert.equal(lines[0], div, 'top divider (v5.0: 18 chars)');
    assert.equal(lines[1], '*⚡ 𝐏𝐑𝐎 𝐒𝐇𝐎𝐑𝐓𝐊𝐄𝐘𝐒*', 'bold-serif heading: ' + lines[1]);
    assert.equal(lines[2], div, 'divider under the title');
    assert.equal(lines[lines.length - 1], div, 'closing divider');
    assert.ok(!sec.text.includes('╭─◈') && !sec.text.includes('╰'), 'no theme-frame chars');
    assert.ok(!sec.text.includes('`'), 'v5.0 zero-backtick');
    assert.ok(lines[3].includes('*01*') && lines[3].includes('.ping — _বটের গতি মাপো_'), 'row 01: ' + lines[3]);
    assert.ok(lines[4].includes('.apk') && !lines[4].includes('কমান্ড:'), 'fake desc bare: ' + lines[4]);
    assert.ok(lines[5].includes('.uptime') && !lines[5].includes(' — '), 'empty desc bare: ' + lines[5]);
    assert.deepEqual(sec.numbered, [{ n: 1, cmd: 'ping' }, { n: 2, cmd: 'apk' }, { n: 3, cmd: 'uptime' }]);
    assert.equal(sec.nextIndex, 4);
});

test('K/section: subtitle line renders under the title with the live count badge', () => {
    const sec = buttonEngine.buildPremiumMenuSection('⚡ PRO SHORTKEYS', [
        { cmd: 'ping', desc: 'বটের গতি মাপো' }
    ], 1, '.', '১–২ অক্ষরে ফাস্ট কন্ট্রোল • ১১টি');
    const lines = sec.text.split('\n');
    assert.equal(lines[0], '━'.repeat(18), 'top divider');
    assert.equal(lines[1], '*⚡ 𝐏𝐑𝐎 𝐒𝐇𝐎𝐑𝐓𝐊𝐄𝐘𝐒*', 'title');
    assert.equal(lines[2], '_১–২ অক্ষরে ফাস্ট কন্ট্রোল • ১১টি_', 'subtitle + count badge: ' + lines[2]);
    assert.equal(lines[3], '━'.repeat(18), 'divider under the subtitle');
    assert.ok(lines[4].includes('*01*'), 'first row follows the subtitle divider');
});

test('K/section: rows stay mobile-safe (each line <= 80 code points)', () => {
    const { scanCommands } = require('../lib/mayaCommandRegistry');
    const path = require('path');
    const { registry } = scanCommands(path.join(__dirname, '..', 'commands'));
    const sec = buttonEngine.buildPremiumMenuSection('TEST',
        registry.list().map((e) => ({ cmd: String(e.name || '').replace(/^\./, ''), desc: e.descBengali || '' })),
        1, '.');
    const long = sec.text.split('\n').filter((l) => [...l].length > 80);
    assert.deepEqual(long, [], 'over-long rows:\n' + long.slice(0, 3).join('\n'));
    // No description ever repeats its own command name.
    for (const line of sec.text.split('\n')) {
        const m = /\*(\d{2,3})\* ▸ \.([A-Za-z0-9_-]+)(?: — _([^_]+)_)?/.exec(line);
        if (m && m[3]) assert.notEqual(m[3], m[2], 'desc repeats name: ' + line);
    }
    // v5.0 — zero backticks, no '…' truncation anywhere in the render.
    assert.ok(!sec.text.includes('`'), 'no backticks in the full-registry render');
    assert.ok(!sec.text.includes('…'), 'no ellipsis truncation in the render');
});

// --- G: Read More cuts at section boundaries ----------------------------------

test('G/readmore: line-limit cut lands BETWEEN sections, never mid-section', () => {
    const mkSec = (title, n) => buttonEngine.buildPremiumMenuSection(title,
        Array.from({ length: n }, (_, i) => ({ cmd: 'c' + (i + 1), desc: 'বিবরণ' })), 1, '.').text;
    const header = help.buildHelpFrame('মায়া', [
        { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0' }
    ]);
    const body = help.buildFullIndexBody(header, [mkSec('A', 6), mkSec('B', 6), mkSec('C', 6)]);
    assert.ok(body.includes(formatter.READ_MORE), 'marker present');
    const head = body.split(formatter.READ_MORE)[0];
    const tail = body.split(formatter.READ_MORE)[1];
    // Head ends with a complete section (its closing divider), tail starts
    // with the next section's opening divider.
    assert.ok(head.trimEnd().endsWith('━'.repeat(18)), 'head ends at a section boundary');
    assert.ok(tail.trimStart().startsWith('━'.repeat(18)), 'tail starts at a section boundary');
    // No section is split: every `NN` row number appears exactly once
    // across head+tail, and the tail still holds the last section.
    assert.ok(tail.includes('𝐂'), 'tail holds the last section');
    assert.ok(!head.includes('𝐂'), 'head holds no rows of the last section');
});

test('G/readmore: no boundaries -> falls back to the 15-line cut (F4 fixture)', () => {
    const sections = Array.from({ length: 9 }, (_, i) =>
        Array.from({ length: 6 }, (_, j) => `SEC-${i + 1} লাইন ${j + 1} abcdefghij`).join('\n'));
    const frame = help.buildHelpFrame('মায়া Command Index', [
        { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0-ULTRA' }
    ]);
    const body = help.buildFullIndexBody(frame, sections);
    const head = body.split(formatter.READ_MORE)[0];
    assert.equal(head.trimEnd().split('\n').length, 15, 'head stays 15 lines without boundaries');
});

test('G/readmore: char-path cut also lands on a boundary and loses no text', () => {
    // Short sections (4 rows each) so the ~1000-char cut falls BETWEEN
    // sections, not inside a long one: 8 sections x ~165 chars.
    const mkSec = (title, n) => buttonEngine.buildPremiumMenuSection(title,
        Array.from({ length: n }, (_, i) => ({ cmd: 'cmd' + (i + 1), desc: 'বিবরণ' })), 1, '.').text;
    const plain = Array.from({ length: 8 }, (_, i) => mkSec('S' + (i + 1), 4)).join('\n');
    assert.ok(formatter.visibleLength(plain) > 1000, 'fixture must exceed the char limit');
    const cut = formatter.applyReadMore(plain);
    assert.ok(cut.includes(formatter.READ_MORE), 'marker present');
    const head = cut.split(formatter.READ_MORE)[0];
    const tail = cut.split(formatter.READ_MORE)[1];
    assert.ok(head.trimEnd().endsWith('━'.repeat(18)), 'char-path head ends at a boundary');
    assert.ok(tail.trimStart().startsWith('━'.repeat(18)), 'char-path tail starts at a boundary');
    // Lossless: head + tail (minus the marker) reconstruct the input.
    const rebuilt = head.trimEnd() + '\n' + tail.trimStart();
    assert.equal(rebuilt, plain, 'no text lost between head and tail');
});

// --- K: live Info card + G: header rows ---------------------------------------

test('K/info: buildHomeInfoRows carries live values, never hardcoded', () => {
    const rows = help.buildHomeInfoRows({
        greetingLine: '🌅 *শুভ সকাল, Prime!*',
        asstName: 'মায়া', verClean: '2.2.0-ULTRA', ownerName: 'প্রাইম মনির',
        apiMode: 'MAYA', prefix: '.', ramGauge: '123/256MB [▰▰▱▱▱] 48%',
        uptime: '3h 12m', timeInfo: { time: '12:30:00', date: '01/12/2026' },
        liveModeText: 'PUBLIC', totalCount: 297, runtimeLabel: 'PRIME CLOUD'
    });
    const byLabel = {};
    for (const r of rows) if (r.label) byLabel[r.label] = r.value;
    assert.equal(rows.length, 11, '11 rows (card cap is 12)');
    assert.equal(byLabel.PREFIX, '.', 'v5.0: plain prefix, no backticks');
    assert.equal(byLabel.MODE, 'ᴘᴜʙʟɪᴄ');
    assert.equal(byLabel.PLUGINS, '297', 'live plugin count, not hardcoded');
    assert.equal(byLabel.PLATFORM, 'PRIME CLOUD');
    assert.ok(byLabel.CORE.includes('v2.2.0-ULTRA'), 'live version');
    assert.ok(byLabel.TIME.includes('12:30:00') && byLabel.TIME.includes('01/12/2026'), 'Dhaka time+date');
    assert.equal(byLabel.OWNER, 'প্রাইম মনির');
    assert.ok(rows[0].raw.includes('Prime'), 'greeting carries the user');
    assert.ok(!JSON.stringify(rows).includes('1000+'), 'no "1000+ commands" claim');
});

test('G/header: full-index header rows carry NO command count (count lives once, in headerSubtitle)', () => {
    const rows = help.buildFullIndexHeaderRows({
        asstName: 'মায়া', verClean: '2.2.0-ULTRA', ownerName: 'প্রাইম মনির',
        apiMode: 'MAYA', runtimeLabel: 'PRIME CLOUD'
    });
    assert.ok(!JSON.stringify(rows).includes('Cmds'), 'no count in ENGINE row');
    assert.ok(!/\d{2,}/.test(JSON.stringify(rows).replace('2.2.0-ULTRA', '')), 'no other count hiding in rows');
});

test('G+K/footer: MENU_FOOTER is exactly the brandFooter constant (v8.0 U9)', () => {
    assert.equal(help.MENU_FOOTER, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    assert.equal(help.DYNAMIC_MENU_CAP, 300, 'dynamic cap raised 250 -> 300');
});

// --- integration: helpCommand through the stubbed sender -----------------------

test('G+K/home: .m home has no triple prompt, one divider language, live Info card', async () => {
    captured.length = 0;
    await help(fakeSock, '123@s.whatsapp.net', fakeMessage('.m'));
    assert.equal(captured.length, 1);
    const { body, footer, buttons } = captured[0];
    assert.equal(footer, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    assert.ok(!body.includes('👇 সব'), 'no "👇 সব N কমান্ড" line');
    assert.ok(!body.includes('.m <শব্দ>'), 'no ".m <শব্দ>" tip line');
    assert.ok(!body.includes('╭─◈') && !body.includes('╰'), 'single divider language (no theme frame)');
    assert.ok(body.includes('━'.repeat(24)), 'formatter divider present');
    assert.ok(body.includes('ᴘʟᴜɢɪɴꜱ') || body.includes('PLUGINS') || body.includes('ᴘʟᴜɢɪɴs'), 'PLUGINS row present');
    assert.ok(body.includes('ᴘʀᴇꜰɪx') || body.includes('PREFIX'), 'PREFIX row present');
    assert.ok(body.includes('ᴘʟᴀᴛꜰᴏʀᴍ') || body.includes('PLATFORM'), 'PLATFORM row present');
    assert.ok(buttons.some((b) => String(b.text || '').includes('ᴄᴏᴍᴍᴀɴᴅ ᴍᴇɴᴜ')), 'single prompt kept: the 📋 button');
});

test('G+K/full-index: .m all is one divider language, numbered 01..N, hint last, no overflow line', async () => {
    captured.length = 0;
    help.resetMenuMapForTests();
    await help(fakeSock, '123@s.whatsapp.net', fakeMessage('.m all'));
    assert.equal(captured.length, 1);
    const { body, footer, headerSubtitle, buttons } = captured[0];
    assert.equal(footer, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    assert.ok(!body.includes('╭─◈') && !body.includes('╰'), 'single divider language');
    assert.ok(!body.includes('কমান্ড:'), 'no fabricated descriptions');
    assert.ok(!body.includes('…আরো'), 'no overflow line (270 dynamic <= 300 cap)');
    assert.ok(body.trimEnd().endsWith(help.MENU_NUMBER_HINT), 'hint is the last line');
    // No duplicate 'Command Index' title in the body card (headerTitle keeps FULL INDEX).
    assert.ok(!body.includes('ᴄᴏᴍᴍᴀɴᴅ ɪɴᴅᴇx'), 'no duplicate Command Index title in body');
    // Count appears exactly once (headerSubtitle), not in the body card.
    // v5.0 integration — the subtitle shows the RENDERED row count
    // (_allNumbered.length), not the registry count: 80 static + 270
    // dynamic = 350 rows in the body, so the subtitle says 350.
    const expectedRows = 80 + help.getDynamicRegistryEntries().length;
    assert.equal(expectedRows, 350, 'live row count re-derived: 80 + 270 (AINCRAD APEX payload 94 + stream 7 slot-split)');
    assert.ok(new RegExp(String(expectedRows)).test(headerSubtitle), 'count once in headerSubtitle: ' + headerSubtitle);
    assert.ok(!/• 297 Cmds/.test(body), 'no second count in the ENGINE row');
    // v5.0 — zero backticks anywhere in the rendered menu.
    assert.ok(!body.includes('`'), 'zero backticks in .m all');
    // v5.0 — every divider line is ≤18 chars (header card 18 + sections 18).
    const divLens = [...body.matchAll(/^━+$/gm)].map((m) => m[0].length);
    assert.ok(divLens.length > 40, 'dividers present: ' + divLens.length);
    assert.ok(divLens.every((n) => n <= 18), 'all dividers ≤18, max ' + Math.max(...divLens));
    assert.ok(!body.includes('━'.repeat(24)), 'no 24-char dividers left in the menu');
    // Numbers run sequential 01..N across the whole body. N is re-derived
    // live: 80 static + 270 dynamic = 350 (v5.0 moved 339 -> 343; v8.0 U13: .sgit → 344 — the
    // static slot shortenings freed 4 real commands from the static-name
    // exclusion set: .antibadword, .anticall, .fact, .shayari; AINCRAD APEX
    // payload 94: +2 static রো, dynamic +2 নেট → 348; stream 7: 22cp
    // স্লট-ফিক্সে ২ রো ভাগ হয়ে ৪ রো → static +2 → 350).
    const nums = [...body.matchAll(/\*(\d{2,3})\*/g)].map((m) => Number(m[1]));
    assert.equal(nums.length, expectedRows, 'numbered rows present: ' + nums.length);
    assert.equal(nums[0], 1);
    for (let i = 0; i < nums.length; i++) assert.equal(nums[i], i + 1, 'gap at ' + i);
    // v5.0 — every rendered row: cmd slot ≤22cp, desc ≤26cp, no '…' in any desc.
    const rowRe = /^\*(\d{2,3})\* ▸ (.*)$/;
    let rowsChecked = 0;
    for (const line of body.split('\n')) {
        const m = rowRe.exec(line);
        if (!m) continue;
        rowsChecked++;
        const rest = m[2];
        const descIdx = rest.indexOf(' — _');
        const slot = (descIdx >= 0 ? rest.slice(0, descIdx) : rest).trim();
        assert.ok([...slot].length <= 22, 'slot >22cp: ' + slot);
        assert.ok(!slot.includes('`'), 'no backtick in slot: ' + slot);
        if (descIdx >= 0) {
            const desc = rest.slice(descIdx + 4).replace(/_$/, '');
            assert.ok(!desc.includes('…'), 'ellipsis in desc: ' + desc);
            assert.ok([...desc].length <= 26, 'desc >26cp (' + [...desc].length + '): ' + desc);
        }
    }
    assert.equal(rowsChecked, expectedRows, 'every row checked for caps');
    // v5.0 — 21 sections (9 curated + 12 dynamic), icons unique, each with
    // a subtitle + live count badge line (`_subtitle • Nটি_`).
    const titleRe = /^\*(\S+) [\u{1D400}-\u{1D7FF}]/u;
    const icons = [];
    for (const line of body.split('\n')) {
        const t = titleRe.exec(line);
        if (t) icons.push(t[1]);
    }
    assert.equal(icons.length, 21, '21 sections, titles: ' + icons.length);
    assert.equal(new Set(icons).size, 21, 'all 21 section icons unique: ' + [...new Set(icons)].join(' '));
    const subLines = body.split('\n').filter((l) => /^_.* • [০-৯]+টি_$/.test(l));
    assert.equal(subLines.length, 21, 'every section has a subtitle + count badge: ' + subLines.length);
    // v5.0 — no stale refs, no old single dynamic wall.
    assert.ok(!/mahiru/i.test(body), 'no mahiru anywhere in the menu');
    assert.ok(!body.includes('নতুন কমান্ড'), 'no single "নতুন কমান্ড" wall');
    // v5.0 — Read More cut lands at a section boundary: the head holds no
    // row lines (no section started), the tail starts with a section divider.
    assert.ok(body.includes(formatter.READ_MORE), 'Read More marker present');
    const head = body.split(formatter.READ_MORE)[0];
    const tail = body.split(formatter.READ_MORE)[1];
    assert.ok(!/\*(\d{2,3})\* ▸ /.test(head), 'head holds no partial section');
    assert.ok(tail.trimStart().startsWith('━'.repeat(18)), 'tail starts at a section boundary');
    // v5.0 — popup count badges: every row carries `• Nটি`, FULL INDEX = ৩৫০টি (stream 7 slot-split).
    const popupRows = buttons[0].sections[0].rows;
    assert.equal(popupRows.length, 10, 'popup rows: 9 categories + FULL INDEX');
    for (const r of popupRows) assert.match(r.description, / • [০-৯]+টি$/, 'count badge: ' + r.description);
    const allRow = popupRows.find((r) => r.id === '.menu all');
    assert.ok(allRow && allRow.description.includes('৩৫০টি'), 'FULL INDEX badge is ৩৫০টি: ' + (allRow && allRow.description));
    // The sent menu is registered for number-reply.
    assert.equal(help.menuMapSizeForTests(), 1, 'menu map has the sent menu');
    assert.ok(body.includes('𝐅𝐔𝐋𝐋') === false, 'body card title is just the assistant name (one title)');
});

test('G+K/full-index: 340 -> in-range, 351 out-of-range; .dl/.pl/.vd resolve via quoted text', async () => {
    captured.length = 0;
    help.resetMenuMapForTests();
    await help(fakeSock, '123@s.whatsapp.net', fakeMessage('.m all'));
    const { body } = captured[0];
    const BOT_JID = '8801869332798@s.whatsapp.net';
    // The task's "340" was N+1 when N was 339; v5.0 re-derived N=343
    // (4 commands surfaced), so 340 now RESOLVES and 344 is out of range;
    // v8.0 U13 re-derived N=344 (.sgit), so 345 is out of range.
    // AINCRAD APEX payload 94 re-derived N=348 (+2 static, dynamic +2),
    // so 340 still RESOLVES and 349 is out of range.
    // Stream 7 re-derived N=350 (22cp slot-split: +2 static rows),
    // so 340 still RESOLVES and 351 is out of range.
    const inRange = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 340,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.ok(inRange && inRange.trigger && inRange.total === 350, '340 resolves now that N=350: ' + JSON.stringify(inRange));
    const over = help.resolveMenuNumberReply({
        stanzaId: 'gone-after-restart', number: 351,
        quotedMessage: { conversation: body },
        quotedParticipant: BOT_JID, botJid: BOT_JID
    });
    assert.deepEqual(over, { outOfRange: true, total: 350 });
    // Arg-needing commands resolve by number (exec runs them with args=''
    // and each command self-reports its usage — no usage-card metadata
    // exists, so the resolver only proves the trigger, not the exec).
    const rowMap = new Map();
    for (const line of body.split('\n')) {
        const m = /^\*(\d{2,3})\* ▸ (\.[^\s—]+)/.exec(line);
        if (m) rowMap.set(Number(m[1]), m[2].replace(/^\./, '').split(/\s+/)[0]);
    }
    for (const want of ['dl', 'pl', 'vd']) {
        const n = [...rowMap.entries()].find(([, t]) => t === want)?.[0];
        assert.ok(n, '.' + want + ' has a number in the menu');
        const r = help.resolveMenuNumberReply({
            stanzaId: 'gone-after-restart', number: n,
            quotedMessage: { conversation: body },
            quotedParticipant: BOT_JID, botJid: BOT_JID
        });
        assert.deepEqual(r, { trigger: want, total: 350, via: 'quoted-text' }, '.' + want + ' resolves');
        assert.equal(help.getMenuTriggerPerm(want), 'any', '.' + want + ' perm is any');
    }
});

test('G/category: .m group drops the redundant hint, keeps the number hint', async () => {
    captured.length = 0;
    await help(fakeSock, '123@s.whatsapp.net', fakeMessage('.m group'));
    assert.equal(captured.length, 1);
    const { body, footer } = captured[0];
    assert.equal(footer, '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ');
    assert.ok(!body.includes('💡 অন্য ক্যাটাগরি'), 'redundant category hint gone');
    assert.ok(body.trimEnd().endsWith(help.MENU_NUMBER_HINT), 'number hint is the last line');
    assert.ok(body.includes('*01*'), 'category rows are numbered (v5.0 badge)');
    assert.ok(!body.includes('`'), 'v5.0 zero-backtick in category view');
});
