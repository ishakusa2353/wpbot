'use strict';
/**
 * V80_unit16_buttons_symbols — BUTTONS + SYMBOLS AUDIT BUILD (U16, Shizuka).
 *
 * Prime (2026-12-03 23:46): earlier the bot gave small audio/video — now
 * bigger; a repo must not be that big without asking first; add buttons
 * everywhere they CAN go (audit first, honestly list the cannots); the
 * 4 symbol sites he gave were harvested but nothing landed in the bot —
 * use many more high-quality stylish symbols.
 *
 * This unit:
 *  (1) fixes the 7 remaining 4-quick_reply sites (heal, MAYA AI panel,
 *      .img remix, news hub, GROUP CONTROL, ENGINE HUB, sessions hub) to
 *      3 chips + 1 drawer FIRST (the boot-card proven pattern);
 *  (2) restyles raw error-report labels + the settings back chip;
 *  (3) builds the §5.2 buttons that were designed but never built —
 *      APK repo card (⌘ সোর্স কোড), APK delivery follow-up controls
 *      (⌘ সোর্স কোড / 🏷 রিলিজ নাও / 📱 লেটেস্ট APK, repo known only),
 *      .sg delivery release controls (best-effort probe), and 1/2/3
 *      number chips on both ambiguous ask cards (tap → A1.3 path);
 *  (4) applies the §5.1 symbol set (💾→▣, ⬇️→⬇, 🛡️→🛡, GitHub ⭐→★).
 *
 * Pins MUST NOT move (307/304/377/424/301/377/344) — buttons and symbols
 * add NO commands. Card-structure assertions are source-level (the same
 * approach as V80_unit16_buttons_premium.test.js); symbol assertions are
 * behavioural on the real builders.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const BANNED_CAPS = ['DASHBOARD', 'VV VAULT', 'SESSIONS', 'HEALTH', 'MENU', 'PING', 'OWNER', 'SETTINGS', 'DOCTOR', 'RAM CLEAN', 'BACKUP', 'LOGS', 'STATUS', 'ID SHIELD', 'VOICE TEST', 'MAIN MENU', 'WORLD', 'GROUP LIST', 'RESET API'];

// Slice from a unique anchor to the first end-needle after it.
function sliceFrom(src, anchor, endNeedle) {
    const start = src.indexOf(anchor);
    assert.ok(start >= 0, `anchor missing: ${JSON.stringify(anchor)}`);
    const end = src.indexOf(endNeedle, start);
    assert.ok(end > start, `block end (${JSON.stringify(endNeedle)}) not found after anchor`);
    return src.slice(start, end);
}

function countRe(block, re) {
    return (block.match(re) || []).length;
}

function labelTexts(block) {
    return [...block.matchAll(/text:\s*'([^']*)'/g)].map((m) => m[1]);
}

function rowIds(block) {
    const norm = block.split('${p}').join('.');
    const out = [];
    for (const m of norm.matchAll(/\bid:\s*(?:`([^`]+)`|'([^']+)')/g)) {
        out.push(m[1] ?? m[2]);
    }
    return out;
}

function assertPremiumBlock(block, { quickReply = 3, singleSelect = 1, drawerRows = [], keptIds = [] }) {
    assert.equal(countRe(block, /type:\s*'quick_reply'/g), quickReply, `expected ${quickReply} quick_reply`);
    assert.equal(countRe(block, /type:\s*'single_select'/g), singleSelect, `expected ${singleSelect} single_select`);
    if (singleSelect > 0) {
        assert.ok(
            block.indexOf("type: 'single_select'") < block.indexOf("type: 'quick_reply'"),
            'single_select drawer must come FIRST'
        );
    }
    for (const id of drawerRows) {
        assert.ok(rowIds(block).includes(id), `drawer must carry row id ${id}`);
    }
    for (const id of keptIds) {
        assert.ok(rowIds(block).includes(id), `kept button id missing: ${id}`);
    }
    for (const label of labelTexts(block)) {
        const visible = [...label].length;
        assert.ok(visible <= 20, `label too long (${visible}): ${label}`);
        assert.ok(!label.includes('↩'), `label must not carry ↩: ${label}`);
        for (const banned of BANNED_CAPS) {
            assert.ok(!label.includes(banned), `label must not be ALL-CAPS ${banned}: ${label}`);
        }
    }
}

describe('V80_unit16_buttons_symbols — 4-chip fixes', () => {
    test('.heal card (selfHealer.js): 3 chips + drawer (.heal logs)', () => {
        const block = sliceFrom(read('lib/selfHealer.js'), 'async function sendHealerInteractiveCard', 'return safeSend(sock, chatId, { text: bodyText }');
        assertPremiumBlock(block, {
            drawerRows: ['.heal logs'],
            keptIds: ['.doc', '.ram', '.bk']
        });
    });

    test('MAYA AI panel (chatbot.js): 3 chips + drawer (.menu)', () => {
        const block = sliceFrom(read('commands/chatbot.js'), 'CONTROL PANEL', '\n                quoted: message');
        assertPremiumBlock(block, {
            drawerRows: ['.menu'],
            keptIds: ['.maya status', '.maya idguard', '.v test']
        });
    });

    test('.img remix (imagine.js): 3 chips + drawer (3D style)', () => {
        const block = sliceFrom(read('commands/imagine.js'), '🎨 INSTANT REMIX', '}).catch');
        assertPremiumBlock(block, { quickReply: 3, singleSelect: 1 });
        const ids = rowIds(block);
        assert.ok(ids.some((id) => id.includes('--3d')), 'drawer must carry the 3D style id');
        assert.ok(ids.some((id) => id.includes('--cyber')), 'cyberpunk chip kept');
        assert.ok(ids.some((id) => id.includes('--anime')), 'anime chip kept');
        assert.ok(block.indexOf("type: 'single_select'") < block.indexOf("type: 'quick_reply'"), 'drawer FIRST');
    });

    test('news hub (news.js): 3 chips + drawer (.news world)', () => {
        const block = sliceFrom(read('commands/news.js'), 'LIVE FEED', '\n                quoted: message || undefined');
        assertPremiumBlock(block, {
            drawerRows: ['.news world'],
            keptIds: ['.news bd', '.news tech', '.news sports']
        });
    });

    test('GROUP CONTROL (main.js): 3 chips + drawer (.g status)', () => {
        const block = sliceFrom(read('main.js'), '• GROUP CONTROL', '\n                quoted: message');
        assertPremiumBlock(block, {
            drawerRows: ['.g status'],
            keptIds: ['.g off', '.g on', '.g chat on']
        });
    });

    test('ENGINE HUB (main.js): 3 chips + drawer (.ra — reset leaves the chips)', () => {
        const block = sliceFrom(read('main.js'), '• ENGINE HUB', '\n                quoted: message');
        assertPremiumBlock(block, {
            drawerRows: ['.ra'],
            keptIds: ['.api set maya', '.api set mahiru', '.api models']
        });
    });

    test('sessions hub (sessionManager.js): drawer ONLY when a sub-session exists', () => {
        const block = sliceFrom(read('lib/sessionManager.js'), 'async function sendSessionsDashboard', '\n    if (typeof safeSendFn');
        // The drawer is built inside `if (firstSub)`; the 2 base chips
        // are pushed unconditionally afterwards.
        const ifIdx = block.indexOf('if (firstSub)');
        assert.ok(ifIdx >= 0, 'conditional firstSub block missing');
        const drawerIdx = block.indexOf("type: 'single_select'", ifIdx);
        const refreshIdx = block.indexOf('ʀᴇꜰʀᴇꜱʜ ʜᴜʙ', ifIdx);
        assert.ok(drawerIdx > ifIdx, 'drawer built inside the firstSub branch');
        assert.ok(drawerIdx < refreshIdx, 'drawer built before the unconditional base chips');
        assert.equal(countRe(block, /type:\s*'quick_reply'/g), 2, 'only the 2 base chips are quick_reply');
        assert.ok(block.includes('🐏 ꜰʟᴜꜱʜ ʀᴀᴍ'), 'FLUSH RAM label untouched');
    });

    test('error-report cards (main.js + index.js): premium labels, same ids', () => {
        for (const rel of ['main.js', 'index.js']) {
            const src = read(rel);
            assert.ok(src.includes("text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ'"), `${rel}: dashboard chip relabelled`);
            assert.ok(src.includes("text: '🩺 ʜᴇᴀʟ ʟᴏɢꜱ'"), `${rel}: heal-logs chip relabelled`);
            assert.ok(!src.includes("text: '📊 .dash'"), `${rel}: raw .dash label gone`);
            assert.ok(!src.includes("text: '🩺 .heal logs'"), `${rel}: raw .heal logs label gone`);
            assert.ok(src.includes("id: '.dash'"), `${rel}: .dash id kept`);
            assert.ok(src.includes("id: '.heal logs'"), `${rel}: .heal logs id kept`);
        }
    });

    test('settings back chip: ⬅ text form (no VS16)', () => {
        const src = read('commands/settings.js');
        assert.ok(src.includes("text: '⬅ সেটিংস'"), 'back chip uses text-form arrow');
        assert.ok(!src.includes("text: '⬅️ সেটিংস'"), 'VS16 arrow gone from the back chip');
    });
});

describe('V80_unit16_buttons_symbols — §5.2 buttons (designed, never built)', () => {
    test('APK repo card (apk.js): ⌘ সোর্স কোড chip, repo-known only', () => {
        const block = sliceFrom(read('commands/apk.js'), 'রেপো-কার্ডে', 'if (!apk.url) {');
        assert.ok(block.includes("text: '⌘ সোর্স কোড'"), 'source chip present');
        assert.ok(block.includes('`.sg ${apk.owner}/${apk.repo}`'), 'source chip id is .sg owner/repo');
        assert.ok(block.includes("apk.source === 'github' && apk.owner && apk.repo"), 'chip gated on known repo');
        assert.equal(countRe(block, /type:\s*'quick_reply'/g), 1, 'exactly 1 chip on the repo card');
        assert.ok(!block.includes('রিলিজ নাও'), 'no release chip on the no-release card');
    });

    test('APK delivery follow-up (apk.js): 3 controls when repo+release, 1 when repo only', () => {
        const block = sliceFrom(read('commands/apk.js'), 'ফলো-আপ কন্ট্রোল কার্ড', 'apk controls sent');
        assert.ok(block.includes("text: '⌘ সোর্স কোড'"), 'source chip present');
        assert.ok(block.includes("text: '🏷 রিলিজ নাও'"), 'release chip present');
        assert.ok(block.includes("text: '📱 লেটেস্ট APK'"), 'latest-APK chip present');
        assert.ok(block.includes('`.sg ${apk.owner}/${apk.repo}`'), 'source id');
        assert.ok(block.includes('`.apk get ${apk.owner}/${apk.repo}`'), 'release id');
        assert.ok(block.includes("apk.kind === 'APK' || apk.kind === 'XAPK'"), 'release chips gated on a real release asset');
        assert.ok(block.includes("apk.source === 'github'"), 'whole card gated on GitHub source');
    });

    test('.sg delivery controls (sgit.js): release probe, 2 chips only when an asset exists', () => {
        const block = sliceFrom(read('commands/sgit.js'), 'রিলিজ-প্রোব (best-effort', 'sgit controls sent');
        assert.ok(block.includes('fetchLatestRelease(repo.owner, repo.repo'), 'release probe uses the existing helper');
        assert.ok(block.includes('rel.asset'), 'chips gated on a real release asset');
        assert.ok(block.includes("text: '📱 লেটেস্ট APK'"), 'latest-APK chip present');
        assert.ok(block.includes("text: '🏷 রিলিজ নাও'"), 'release chip present');
        assert.ok(block.includes('`.apk get ${repo.owner}/${repo.repo}`'), 'release id');
        assert.ok(!block.includes('সোর্স কোড'), 'no source chip — the user just got the source');
    });

    test('ambiguous ask cards: 1/2/3 chips from the real candidate count', () => {
        for (const rel of ['commands/apk.js', 'commands/sgit.js']) {
            const block = sliceFrom(read(rel), 'numChips', 'if (apkAskStore) {');
            assert.ok(block.includes('.slice(0, 3)'), `${rel}: chips capped at 3`);
            assert.ok(block.includes("text: String(i + 1), id: String(i + 1)"), `${rel}: chip ids are 1/2/3`);
            assert.ok(block.includes("sendInteractiveCard"), `${rel}: interactive card used`);
            assert.ok(block.includes('sock.sendMessage'), `${rel}: text fallback kept`);
        }
    });

    test('ask tap flows through the A1.3 path (button tap arrives as rawText)', () => {
        const apkAskStore = require('../lib/apkAskStore');
        apkAskStore.resetForTests();
        const CHAT = '120363000000000001@g.us';
        const PRIME = '8801869332798@s.whatsapp.net';
        apkAskStore.registerAsk({
            chatJid: CHAT, askerJid: PRIME, kind: 'apk', query: 'free fire',
            candidates: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
            stanzaId: 'ask-9',
        });
        // A button tap carries no quoted stanza — consumeAsk must still match.
        const hit = apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' });
        assert.ok(hit, 'tap "1" consumes the ask');
        assert.equal(hit.candidate.name, 'A', 'tap "1" picks the first candidate');
        assert.equal(apkAskStore.consumeAsk({ chatJid: CHAT, senderJid: PRIME, text: '1' }), null, 'ask is one-shot');
    });
});

describe('V80_unit16_buttons_symbols — §5.1 symbol set', () => {
    test('glyph codepoints are the exact §5.1 values (no VS16 neighbours)', () => {
        assert.equal('▣'.codePointAt(0), 0x25A3, 'size = U+25A3 BLACK SQUARE WITH WHITE...');
        assert.equal('★'.codePointAt(0), 0x2605, 'GitHub star = U+2605 BLACK STAR');
        assert.equal('⬇'.codePointAt(0), 0x2B07, 'download arrow = U+2B07 (text form)');
        assert.equal('🛡'.codePointAt(0), 0x1F6E1, 'shield = U+1F6E1 (text form)');
        assert.equal('⌘'.codePointAt(0), 0x2318, 'source = U+2318 PLACE OF INTEREST SIGN');
        assert.equal('⋯'.codePointAt(0), 0x22EF, 'drawer = U+22EF MIDLINE HORIZONTAL ELLIPSIS');
        assert.equal('⬅'.codePointAt(0), 0x2B05, 'back arrow = U+2B05 (text form)');
    });

    test('mediaCardBuilder: ▣/⬇/🛡 in output, 💾/⬇️/🛡️ gone, ⭐ kept for store rating', () => {
        const mb = require('../lib/ui/mediaCardBuilder');
        const card = mb.buildApkCard({
            name: 'Test App', version: '1.2.3', packageId: 'com.test.app',
            developer: 'Dev', source: 'APKPure', sizeText: '155.8 MB',
            kindText: 'APK', rating: '4.5', downloads: '12M',
            minSdk: '21', trusted: 'Verified',
        });
        assert.ok(card.includes('▣ 155.8 MB'), 'size uses ▣');
        assert.ok(card.includes('⬇ 12M'), 'downloads use text-form ⬇');
        assert.ok(card.includes('🛡 Verified'), 'trust uses text-form 🛡');
        assert.ok(card.includes('⭐ 4.5'), 'store rating keeps ⭐');
        assert.ok(!card.includes('💾'), 'no 💾 left');
        assert.ok(!card.includes('⬇️'), 'no VS16 download arrow left');
        assert.ok(!card.includes('🛡️'), 'no VS16 shield left');
        assert.ok(!card.includes('\uFE0F'), 'no variation selector in the card at all');

        const q = mb.qualityLine('720P', 19.9 * 1024 * 1024);
        assert.ok(q.includes('▣ 20.9 MB'), 'quality line uses ▣');
        assert.ok(!q.includes('💾'), 'quality line has no 💾');
    });

    test('sgit ambiguous card: GitHub stars are ★, never ⭐', () => {
        const sgit = require('../commands/sgit');
        const card = sgit.buildSgitAmbiguousCard('flow', [
            { name: 'meta/flow', fullName: 'meta/flow', stars: 22325 },
            { name: 'flow/flow', fullName: 'flow/flow', stars: 100 },
        ]);
        assert.ok(card.includes('★'), 'stars render as ★');
        assert.ok(!card.includes('⭐'), 'no store ⭐ on a GitHub card');
        assert.ok(card.includes('22,325'), 'star count kept');
    });

    test('apk ambiguous card: body unchanged (numbers only, no glyph change)', () => {
        const apk = require('../commands/apk');
        const card = apk.buildAmbiguousCard('free fire', [
            { name: 'Free Fire', package: 'com.dts.freefireth' },
            { name: 'Free Fire MAX', package: 'com.dts.freefiremax' },
        ]);
        assert.ok(card.includes('1. Free Fire'), 'first candidate listed');
        assert.ok(card.includes('2. Free Fire MAX'), 'second candidate listed');
        assert.ok(card.includes('1, 2 বা 3 লিখো'), 'typed-number instruction kept');
    });
});
