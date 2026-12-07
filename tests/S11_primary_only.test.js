'use strict';
// Stage 1 S11 — settings primary-only entries (plan §3.2, §5 C-4, §6 S11).
//
// Verifies the fix for the S2-flagged live leak: settings.js
// getActiveSessionOwnerEntries() used to aggregate the WHOLE
// __MAYA_SESSION_OWNERS__ Map, so the Tier-2 Dynamic path
// (settings.getAllOwnerNumbers() -> getActiveSessionOwnerEntries) made
// isOwnerOrSudo(ownerA, sockB) return TRUE cross-session (verified live
// 2026-11-29, pre-fix). After the S11 narrowing it must return ONLY the
// 'primary' entry (+ legacy single-session entry) — never a sub-session
// owner's entry — while Root Super Owner global authority stays intact.
//
// Fixture: a primary session (root) + two sub-bot sessions, each with its
// own owner. Plain node:test + node:assert/strict. main.js / index.js are
// never required (they boot the bot on require); only settings.js and
// lib/isOwner.js are loaded, with the globals set BEFORE requiring them
// (same pattern as tests/S2_subowner_regression.test.js).
//
// NOTE on ordering: lib/isOwner.js memoizes its owner snapshot for 2.5s
// (SNAPSHOT_TTL_MS), so every test that mutates the globals uses ONLY the
// settings-level functions (fresh on every call) and runs AFTER all
// isOwnerOrSudo checks against the Map fixture.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const SETTINGS_SRC = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');

const ROOT_PHONE = '8801869332798'; // default root owner (settings.js fallback)
const SUB_BOT_A = '8801111111111';
const SUB_BOT_B = '8802222222222';
const OWNER_A = '8801999999999'; // owner of sub-bot A only
const OWNER_B = '8801888888888'; // owner of sub-bot B only
const STRANGER = '8801777777777';
const LEGACY_PHONE = '8801555555555';

const rootJid = `${ROOT_PHONE}@s.whatsapp.net`;
const ownerAJid = `${OWNER_A}@s.whatsapp.net`;
const ownerBJid = `${OWNER_B}@s.whatsapp.net`;
const strangerJid = `${STRANGER}@s.whatsapp.net`;

function setMapFixture() {
    global.__MAYA_SESSION_OWNERS__ = new Map([
        ['primary', { phone: ROOT_PHONE, lid: '214401160331317@lid', isRoot: true, role: 'primary' }],
        [SUB_BOT_A, { phone: OWNER_A, lid: '', isRoot: false, role: 'sub' }],
        [SUB_BOT_B, { phone: OWNER_B, lid: '', isRoot: false, role: 'sub' }],
    ]);
    global.__MAYA_SESSION_OWNER__ = null;
}

setMapFixture();

// Fresh requires AFTER the globals are set.
delete require.cache[require.resolve(path.join(APP_ROOT, 'settings'))];
delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/isOwner'))];
const settings = require(path.join(APP_ROOT, 'settings'));
const isOwnerMod = require(path.join(APP_ROOT, 'lib/isOwner'));

const sockA = { user: { id: `${SUB_BOT_A}:1@s.whatsapp.net` } };
const sockB = { user: { id: `${SUB_BOT_B}:1@s.whatsapp.net` } };
const sockPrimary = { user: { id: `${ROOT_PHONE}:1@s.whatsapp.net` } };

// --- 1. Static: the narrowed function reads only the 'primary' key --------
test('S11/static: getActiveSessionOwnerEntries reads only the primary Map entry', () => {
    assert.ok(SETTINGS_SRC.includes("multi.get('primary')"),
        "settings.js must read only multi.get('primary') from the Map");
    assert.ok(!SETTINGS_SRC.includes('for (const v of multi.values())'),
        'settings.js must no longer aggregate all Map values');
    assert.ok(SETTINGS_SRC.includes("v.isPrimary || v.role === 'primary'"),
        'legacy Array branch must filter to primary entries only');
});

// --- 2. getAllOwnerNumbers: primary-only (sub entries excluded) ------------
test('S11/settings: getAllOwnerNumbers returns root + primary only, never sub owners', () => {
    const all = settings.getAllOwnerNumbers();
    assert.ok(all.includes(ROOT_PHONE), `root ${ROOT_PHONE} must be in getAllOwnerNumbers (${all})`);
    assert.ok(!all.includes(OWNER_A), `sub-owner A ${OWNER_A} must NOT be in getAllOwnerNumbers (${all})`);
    assert.ok(!all.includes(OWNER_B), `sub-owner B ${OWNER_B} must NOT be in getAllOwnerNumbers (${all})`);
    assert.ok(!all.includes(STRANGER), 'stranger must NOT be in getAllOwnerNumbers');
});

// --- 3. isSessionOwnerJid: primary-only -------------------------------------
test('S11/settings: isSessionOwnerJid matches primary, never sub owners or strangers', () => {
    assert.equal(settings.isSessionOwnerJid(rootJid, ''), true, 'primary/root entry must match');
    assert.equal(settings.isSessionOwnerJid(ownerAJid, ''), false, 'sub-owner A must NOT match (was true pre-S11)');
    assert.equal(settings.isSessionOwnerJid(ownerBJid, ''), false, 'sub-owner B must NOT match (was true pre-S11)');
    assert.equal(settings.isSessionOwnerJid(strangerJid, ''), false, 'stranger must NOT match');
    assert.equal(settings.isOwnerJid(ownerAJid, ''), false, 'isOwnerJid must also stop matching sub-owner A globally');
});

// --- 4. Root Super Owner global authority intact ----------------------------
test('S11/settings: root super owner still recognized on every sock', async () => {
    assert.equal(settings.isRootSuperOwner(rootJid, ''), true, 'isRootSuperOwner(root) must stay true');
    assert.equal(settings.isRootSuperOwner(ownerAJid, ''), false, 'sub-owner A is not root');
    assert.equal(await isOwnerMod(rootJid, sockA), true, 'root must be owner on sockA');
    assert.equal(await isOwnerMod(rootJid, sockB), true, 'root must be owner on sockB');
    assert.equal(await isOwnerMod(rootJid, sockPrimary), true, 'root must be owner on the primary sock');
});

// --- 5. Sub-owner recognised ONLY on their own sock (positive control) ------
test('S11/isOwner: sub-owner recognised only on their own sock', async () => {
    assert.equal(await isOwnerMod(ownerAJid, sockA), true, 'owner A must be owner on own sockA');
    assert.equal(await isOwnerMod(ownerBJid, sockB), true, 'owner B must be owner on own sockB');
    assert.equal(await isOwnerMod(ownerAJid, sockB), false, 'owner A must NOT be owner on sockB (leak closed)');
    assert.equal(await isOwnerMod(ownerBJid, sockA), false, 'owner B must NOT be owner on sockA (leak closed)');
    assert.equal(await isOwnerMod(ownerAJid, sockPrimary), false, 'owner A must NOT be owner on the primary sock');
    assert.equal(await isOwnerMod(ownerBJid, sockPrimary), false, 'owner B must NOT be owner on the primary sock');
});

// --- 6. Stranger is owner on no sock -----------------------------------------
test('S11/isOwner: stranger is owner on no sock', async () => {
    assert.equal(await isOwnerMod(strangerJid, sockA), false, 'stranger must NOT be owner on sockA');
    assert.equal(await isOwnerMod(strangerJid, sockB), false, 'stranger must NOT be owner on sockB');
    assert.equal(await isOwnerMod(strangerJid, sockPrimary), false, 'stranger must NOT be owner on the primary sock');
    assert.equal(await isOwnerMod.isSessionOwner(strangerJid, sockA), false, 'stranger is not a session owner');
});

// --- 7. Legacy single-session fallback intact (settings-level only) ---------
// Runs last: mutates globals after all isOwnerOrSudo checks above, so the
// 2.5s owner-snapshot memo cannot go stale underneath an assertion.
test('S11/settings: legacy __MAYA_SESSION_OWNER__ single entry still works', () => {
    global.__MAYA_SESSION_OWNER__ = { phone: LEGACY_PHONE, lid: '', isRoot: false };
    assert.equal(settings.isSessionOwnerJid(`${LEGACY_PHONE}@s.whatsapp.net`, ''), true,
        'legacy single-session entry must still match');
    assert.ok(settings.getAllOwnerNumbers().includes(LEGACY_PHONE),
        'legacy single-session phone must still appear in getAllOwnerNumbers');
    assert.equal(settings.isSessionOwnerJid(ownerAJid, ''), false,
        'sub-owner A must still NOT match with a legacy entry present');
    global.__MAYA_SESSION_OWNER__ = null;
});

// --- 8. Legacy Array form: only primary-marked entries (settings-level) -----
test('S11/settings: legacy Array registry returns primary entries only', () => {
    global.__MAYA_SESSION_OWNERS__ = [
        { phone: ROOT_PHONE, lid: '', isRoot: true, role: 'primary' },
        { phone: OWNER_A, lid: '', isRoot: false, role: 'sub' },
        { phone: OWNER_B, lid: '', isRoot: false, isPrimary: false },
    ];
    global.__MAYA_SESSION_OWNER__ = null;
    const all = settings.getAllOwnerNumbers();
    assert.ok(all.includes(ROOT_PHONE), 'primary Array entry must be included');
    assert.ok(!all.includes(OWNER_A), 'sub Array entry (role:sub) must be excluded');
    assert.ok(!all.includes(OWNER_B), 'sub Array entry (isPrimary:false) must be excluded');
    assert.equal(settings.isSessionOwnerJid(ownerAJid, ''), false, 'sub-owner A must NOT match via Array form');
    setMapFixture();
});
