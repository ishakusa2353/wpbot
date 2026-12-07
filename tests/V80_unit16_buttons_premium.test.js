'use strict';
/**
 * V80_unit16_buttons_premium — BUTTONS-PREMIUM (U16, Shizuka).
 *
 * Prime (2026-12-03 21:50): Nobita's bot shows 3 small compact rounded
 * buttons (PING / ALIVE / OWNER) — premium. Maya's cards showed 4–5
 * quick_reply buttons in one message, outside WhatsApp's 3 reply-button
 * shape, with a repetitive ↩ prefix and ALL-CAPS labels — big, tall,
 * square, bad feeling.
 *
 * Rule enforced here: max 3 quick_reply per interactive card; any further
 * action lives in ONE single_select "⋯ ᴀʀᴏ" drawer placed FIRST (the
 * settings/.play proven pattern). Labels stay short, one distinct icon,
 * small-caps, no ↩, no ALL-CAPS. Every kept button keeps its exact id.
 *
 * NOTE on the screenshot: the ↩ ALL-CAPS strings do not exist anywhere in
 * this codebase (the 21:08 card came from a stale deployment, not this
 * code). This unit fixes the REAL defect in the current code — 4–5
 * quick_reply per card — so the live cards render as 3 compact chips
 * + 1 drawer, like Nobita's.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const MARKER = 'BUTTONS-PREMIUM (U16)';
const BANNED_CAPS = ['DASHBOARD', 'VV VAULT', 'SESSIONS', 'HEALTH', 'MENU', 'PING', 'OWNER', 'SETTINGS'];

// Slice a card's button block: from the marker comment to the array's
// closing bracket (each site has its own closing indent).
function sliceBlock(src, endNeedle) {
    const start = src.indexOf(MARKER);
    assert.ok(start >= 0, 'BUTTONS-PREMIUM marker missing');
    const end = src.indexOf(endNeedle, start);
    assert.ok(end > start, `block end (${JSON.stringify(endNeedle)}) not found after marker`);
    return src.slice(start, end);
}

function countRe(block, re) {
    return (block.match(re) || []).length;
}

// All `text: '...'` label values inside a block.
function labelTexts(block) {
    return [...block.matchAll(/text:\s*'([^']*)'/g)].map((m) => m[1]);
}

// All drawer-row + quick_reply ids inside a block, with the `${p}`
// prefix template normalised to '.' (source uses `${p}st`, `.rb`, …).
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
        // Drawer FIRST: single_select appears before the first quick_reply.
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

describe('V80_unit16_buttons_premium', () => {
    test('boot card (index.js): 3 chips + drawer (.st/.p/.m)', () => {
        const block = sliceBlock(read('index.js'), '\n                ]');
        assertPremiumBlock(block, {
            drawerRows: ['.st', '.p', '.m'],
            keptIds: ['.dash', '.vv status', '.bots']
        });
    });

    test('.alive: 3 chips + drawer (.o/.set)', () => {
        const block = sliceBlock(read('commands/alive.js'), '\n    ];');
        assertPremiumBlock(block, {
            drawerRows: ['.o', '.set'],
            keptIds: ['.m', '.dash', '.p']
        });
    });

    test('.dash (main.js): 3 chips + drawer (.rb); FLUSH RAM kept', () => {
        const block = sliceBlock(read('main.js'), '\n            ],');
        assertPremiumBlock(block, {
            drawerRows: ['.rb'],
            keptIds: ['.rm', '.vv list', '.bots']
        });
        assert.ok(block.includes('🐏 ꜰʟᴜꜱʜ ʀᴀᴍ'), 'FLUSH RAM label untouched');
    });

    test('menu hub main card (help.js): drawer + 3 chips, no settings chip', () => {
        const block = sliceBlock(read('commands/help.js'), '\n            ],');
        assertPremiumBlock(block, {
            keptIds: ['.a', '.dash', '.o']
        });
        assert.ok(!rowIds(block).includes('.set'), 'settings shortcut left the chips (typed .set + alive drawer cover it)');
        assert.ok(block.includes('ᴄᴏᴍᴍᴀɴᴅ ᴍᴇɴᴜ'), 'command-menu drawer kept');
    });

    test('drawer row ids are exact command texts', () => {
        for (const [rel, end] of [
            ['index.js', '\n                ]'],
            ['commands/alive.js', '\n    ];'],
            ['main.js', '\n            ],']
        ]) {
            const block = sliceBlock(read(rel), end);
            for (const id of rowIds(block)) {
                assert.ok(id.startsWith('.'), `drawer row id must be a command text: ${id}`);
            }
        }
    });
});
