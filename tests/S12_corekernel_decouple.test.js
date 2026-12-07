'use strict';
// Stage 1 S12 — settings/isOwner coreKernel decoupling (plan §3.2, §5 C-2, §6 S12).
//
// At HEAD 8ece155e (S11) settings.js still required lib/coreKernel and used
// three of its exports:
//   * normalizeCanonicalPhone / normalizeCanonicalLid (normalizePhone/Lid)
//   * verifyProtocolAuthority (isRootMatchLocal — a load-bearing security
//     decision: who counts as Root Super Owner)
//   * getTelemetryJid (getOwnerJid)
// lib/isOwner.js had NO coreKernel require/call at this HEAD — S2 already
// removed them (verified against the S2 base 31297a33, where the require +
// verifyProtocolAuthority call were still present). This file therefore
// asserts the isOwner half stays decoupled and covers the settings half.
//
// Replacement behaviour (fail CLOSED, never fail open):
//   * normalizePhone — the kernel's pure canonical rules inlined verbatim
//     (BD bare-number guess, '+'/'00' explicit-country rule, 10-15 digit
//     length gate, @g.us/@lid rejection). Anything invalid -> ''.
//   * normalizeLid — the old inline fallback (identical algorithm) is now
//     the sole implementation.
//   * isRootMatchLocal — local exact match against ROOT_SUPER_OWNER /
//     ROOT_SUPER_OWNER_LID only. In the repo's unsealed state the kernel's
//     dev bootstrap derived its digests from these same two values, so
//     every input the kernel accepted is also accepted locally (local is a
//     superset only for bare `01...` numbers, via the BD guess the kernel
//     call did not apply). No sealed-state digest path exists in the repo
//     (__SEALED__ false, empty digest lists). Uncertainty -> false.
//   * getOwnerJid — returns `${ROOT_SUPER_OWNER}@s.whatsapp.net` directly;
//     in the unsealed state the kernel call fell back to that same value.
//
// Also includes an S11 regression: the primary-only narrowing
// (getActiveSessionOwnerEntries) must be unchanged by this step.
//
// Plain node:test + node:assert/strict. main.js / index.js are never
// required (they boot the bot on require); only settings.js and
// lib/isOwner.js are loaded, with the session globals set BEFORE
// requiring them (same pattern as tests/S11_primary_only.test.js).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const SETTINGS_SRC = fs.readFileSync(path.join(APP_ROOT, 'settings.js'), 'utf8');
const ISOWNER_SRC = fs.readFileSync(path.join(APP_ROOT, 'lib', 'isOwner.js'), 'utf8');

const ROOT_PHONE = '8801869332798'; // default root owner (settings.js fallback)
const ROOT_LID = '214401160331317@lid';
const SUB_BOT_A = '8801111111111';
const SUB_BOT_B = '8802222222222';
const OWNER_A = '8801999999999'; // owner of sub-bot A only
const OWNER_B = '8801888888888'; // owner of sub-bot B only
const STRANGER = '8801777777777';

const rootJid = `${ROOT_PHONE}@s.whatsapp.net`;
const ownerAJid = `${OWNER_A}@s.whatsapp.net`;
const ownerBJid = `${OWNER_B}@s.whatsapp.net`;
const strangerJid = `${STRANGER}@s.whatsapp.net`;

// Strip // line comments and /* */ block comments so the source-text
// assertions below only catch CODE references, not S12 explanatory comments.
function stripComments(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '$1');
}

const SETTINGS_CODE = stripComments(SETTINGS_SRC);
const ISOWNER_CODE = stripComments(ISOWNER_SRC);

// S11 fixture: primary session (root) + two sub-bot sessions.
global.__MAYA_SESSION_OWNERS__ = new Map([
    ['primary', { phone: ROOT_PHONE, lid: ROOT_LID, isRoot: true, role: 'primary' }],
    [SUB_BOT_A, { phone: OWNER_A, lid: '', isRoot: false, role: 'sub' }],
    [SUB_BOT_B, { phone: OWNER_B, lid: '', isRoot: false, role: 'sub' }],
]);
global.__MAYA_SESSION_OWNER__ = null;

// Fresh requires AFTER the globals are set.
delete require.cache[require.resolve(path.join(APP_ROOT, 'settings'))];
delete require.cache[require.resolve(path.join(APP_ROOT, 'lib/isOwner'))];
const settings = require(path.join(APP_ROOT, 'settings'));
const isOwnerMod = require(path.join(APP_ROOT, 'lib/isOwner'));

const sockA = { user: { id: `${SUB_BOT_A}:1@s.whatsapp.net` } };
const sockB = { user: { id: `${SUB_BOT_B}:1@s.whatsapp.net` } };
const sockPrimary = { user: { id: `${ROOT_PHONE}:1@s.whatsapp.net` } };

// --- 1. Static: no coreKernel require/call in either file ------------------
test('S12/static: settings.js has no coreKernel require or code reference', () => {
    assert.ok(!/require\(['"][^'"]*coreKernel['"]\)/.test(SETTINGS_CODE),
        'settings.js must not require coreKernel');
    assert.ok(!/\bcoreKernel\b/.test(SETTINGS_CODE),
        'settings.js code must not reference coreKernel at all');
    assert.ok(!/\bverifyProtocolAuthority\b/.test(SETTINGS_CODE),
        'settings.js code must not call verifyProtocolAuthority');
    assert.ok(!/\bgetTelemetryJid\b/.test(SETTINGS_CODE),
        'settings.js code must not call getTelemetryJid');
});

test('S12/static: lib/isOwner.js has no coreKernel require or code reference', () => {
    assert.ok(!/require\(['"][^'"]*coreKernel['"]\)/.test(ISOWNER_CODE),
        'isOwner.js must not require coreKernel');
    assert.ok(!/\bcoreKernel\b/.test(ISOWNER_CODE),
        'isOwner.js code must not reference coreKernel at all');
    assert.ok(!/\bverifyProtocolAuthority\b/.test(ISOWNER_CODE),
        'isOwner.js code must not call verifyProtocolAuthority');
});

test('S12/static: loading settings.js + isOwner.js never loads coreKernel', () => {
    // The requires above already ran; if either file still required the
    // kernel it would be in require.cache now.
    const loaded = Object.keys(require.cache).some((k) => k.endsWith(`${path.sep}coreKernel.js`));
    assert.equal(loaded, false, 'coreKernel.js must not be in require.cache after loading settings + isOwner');
});

// --- 2. normalizePhone: identical to the kernel's canonical rules ----------
const PHONE_CASES = [
    ['+8801869332798', '8801869332798'],       // explicit '+' country code kept
    ['8801869332798', '8801869332798'],        // already canonical
    ['01869332798', '8801869332798'],          // bare 11-digit BD guess
    ['1869332798', '8801869332798'],           // bare 10-digit BD guess
    ['008801869332798', '8801869332798'],      // '00' international prefix
    ['8801869332798@s.whatsapp.net', '8801869332798'],
    ['8801869332798:1@s.whatsapp.net', '8801869332798'],
    ['+1 415 555 0132', '14155550132'],        // '+' input: digits only, never BD-guessed
    ['123456789', ''],                         // too short
    ['1234567890123456', ''],                  // too long (>15 digits)
    ['', ''],
    ['120@g.us', ''],                          // group JID rejected
    ['214401160331317@lid', ''],               // LID rejected by phone normalizer
    ['not-a-number', ''],
];

test('S12/normalize: settings.normalizePhone matches the kernel output exactly', () => {
    // The kernel file still exists in the tree (D-6: deletion is S13), so
    // compare the inlined replacement against the real kernel function.
    const kernel = require(path.join(APP_ROOT, 'lib', 'coreKernel'));
    for (const [input, expected] of PHONE_CASES) {
        const kernelOut = kernel.normalizeCanonicalPhone(input, 'BD');
        assert.equal(kernelOut, expected, `kernel normalizeCanonicalPhone(${JSON.stringify(input)})`);
        assert.equal(settings.normalizePhone(input), expected,
            `settings.normalizePhone(${JSON.stringify(input)}) must equal ${JSON.stringify(expected)}`);
    }
});

const LID_CASES = [
    ['214401160331317@lid', '214401160331317@lid'],
    ['214401160331317@LID', '214401160331317@lid'],
    ['  214401160331317@lid  ', '214401160331317@lid'],
    ['214401160331317:5@lid', '214401160331317@lid'],
    ['8801869332798@s.whatsapp.net', ''],
    ['214401160331317', ''],
    ['', ''],
];

test('S12/normalize: settings.normalizeLid matches the kernel output exactly', () => {
    const kernel = require(path.join(APP_ROOT, 'lib', 'coreKernel'));
    for (const [input, expected] of LID_CASES) {
        assert.equal(kernel.normalizeCanonicalLid(input), expected,
            `kernel normalizeCanonicalLid(${JSON.stringify(input)})`);
        assert.equal(settings.normalizeLid(input), expected,
            `settings.normalizeLid(${JSON.stringify(input)}) must equal ${JSON.stringify(expected)}`);
    }
});

// --- 3. Fail-closed root authority ------------------------------------------
test('S12/fail-closed: isRootSuperOwner accepts only the root phone/LID', () => {
    assert.equal(settings.isRootSuperOwner(rootJid, ''), true, 'root JID must match');
    assert.equal(settings.isRootSuperOwner('', ROOT_LID), true, 'root LID must match');
    assert.equal(settings.isRootSuperOwner('01869332798', ''), true, 'bare root number matches via BD guess');
    assert.equal(settings.isRootSuperOwner(strangerJid, ''), false, 'stranger JID must NOT match');
    assert.equal(settings.isRootSuperOwner(ownerAJid, ''), false, 'sub-owner A must NOT be root');
    assert.equal(settings.isRootSuperOwner('', ''), false, 'empty input must NOT match');
    assert.equal(settings.isRootSuperOwner('120@g.us', ''), false, 'group JID must NOT match');
    assert.equal(settings.isRootSuperOwner('status@broadcast', ''), false, 'status broadcast must NOT match');
    assert.equal(settings.isRootSuperOwner('', '999999999999999@lid'), false, 'unknown LID must NOT match');
    assert.equal(settings.isRootSuperOwner('8801869332798', ''), true, 'bare canonical root phone matches');
    assert.equal(settings.isRootSuperOwner('8801869332799@s.whatsapp.net', ''), false,
        'one digit off the root must NOT match');
});

test('S12/fail-closed: kernel acceptance is a subset of the local root check', () => {
    // Every input the (unsealed, dev-bootstrapped) kernel accepted as root
    // authority must still be accepted locally — and nothing else may gain
    // root. The only local extras are bare `01...` numbers (BD guess the
    // kernel call did not apply), which are still the root number itself.
    const kernel = require(path.join(APP_ROOT, 'lib', 'coreKernel'));
    const probeJids = [
        rootJid, `+${ROOT_PHONE}@s.whatsapp.net`, '01869332798',
        strangerJid, ownerAJid, '120@g.us', 'status@broadcast', '',
    ];
    for (const jid of probeJids) {
        const kernelSays = kernel.verifyProtocolAuthority(jid, '');
        const localSays = settings.isRootSuperOwner(jid, '');
        if (kernelSays) {
            assert.equal(localSays, true,
                `kernel accepted ${JSON.stringify(jid)} as root — local check must too`);
        }
        if (localSays) {
            const norm = settings.normalizePhone(jid);
            assert.equal(norm, ROOT_PHONE,
                `local root acceptance of ${JSON.stringify(jid)} must be the root number itself`);
        }
    }
    const kernelLid = kernel.verifyProtocolAuthority('', ROOT_LID);
    assert.equal(kernelLid, true, 'kernel must accept the root LID (sanity)');
    assert.equal(settings.isRootSuperOwner('', ROOT_LID), true, 'local check must accept the root LID');
});

test('S12/getOwnerJid: returns the root JID, same as the kernel telemetry JID', () => {
    const kernel = require(path.join(APP_ROOT, 'lib', 'coreKernel'));
    assert.equal(settings.getOwnerJid(), rootJid, 'getOwnerJid must be the root JID');
    assert.equal(kernel.getTelemetryJid(), rootJid,
        'kernel getTelemetryJid (unsealed fallback) must equal the same root JID');
});

// --- 4. Boot/load with coreKernel ABSENT ------------------------------------
test('S12/boot: settings.js + isOwner.js load and work with coreKernel absent', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 's12-nokernel-'));
    try {
        fs.mkdirSync(path.join(tmpDir, 'lib'), { recursive: true });
        fs.copyFileSync(path.join(APP_ROOT, 'settings.js'), path.join(tmpDir, 'settings.js'));
        fs.copyFileSync(path.join(APP_ROOT, 'lib', 'isOwner.js'), path.join(tmpDir, 'lib', 'isOwner.js'));
        // Prove the module really is absent in this copy: no coreKernel.js
        // anywhere under the temp tree.
        assert.throws(() => require.resolve(path.join(tmpDir, 'lib', 'coreKernel')),
            'coreKernel must be unresolvable in the temp tree');
        delete require.cache[require.resolve(path.join(tmpDir, 'settings'))];
        delete require.cache[require.resolve(path.join(tmpDir, 'lib', 'isOwner'))];
        const s2 = require(path.join(tmpDir, 'settings'));
        const io2 = require(path.join(tmpDir, 'lib', 'isOwner'));
        assert.equal(s2.normalizePhone('01869332798'), ROOT_PHONE, 'normalizePhone works without the kernel');
        assert.equal(s2.normalizeLid(ROOT_LID), ROOT_LID, 'normalizeLid works without the kernel');
        assert.equal(s2.isRootSuperOwner(rootJid, ''), true, 'isRootSuperOwner works without the kernel');
        assert.equal(s2.isRootSuperOwner(strangerJid, ''), false, 'fail-closed without the kernel');
        assert.equal(s2.getOwnerJid(), rootJid, 'getOwnerJid works without the kernel');
        assert.equal(typeof io2, 'function', 'isOwner loads without the kernel');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// --- 5. S11 regression: primary-only entries unchanged ----------------------
test('S12/regression-S11: getAllOwnerNumbers still primary-only', () => {
    const all = settings.getAllOwnerNumbers();
    assert.ok(all.includes(ROOT_PHONE), 'root must be in getAllOwnerNumbers');
    assert.ok(!all.includes(OWNER_A), 'sub-owner A must NOT be in getAllOwnerNumbers');
    assert.ok(!all.includes(OWNER_B), 'sub-owner B must NOT be in getAllOwnerNumbers');
    assert.ok(!all.includes(STRANGER), 'stranger must NOT be in getAllOwnerNumbers');
});

test('S12/regression-S11: isSessionOwnerJid still primary-only', () => {
    assert.equal(settings.isSessionOwnerJid(rootJid, ''), true, 'primary/root entry must match');
    assert.equal(settings.isSessionOwnerJid(ownerAJid, ''), false, 'sub-owner A must NOT match');
    assert.equal(settings.isSessionOwnerJid(ownerBJid, ''), false, 'sub-owner B must NOT match');
    assert.equal(settings.isSessionOwnerJid(strangerJid, ''), false, 'stranger must NOT match');
});

test('S12/regression-S11: cross-session isOwnerOrSudo still false, own-sock true', async () => {
    assert.equal(await isOwnerMod(rootJid, sockA), true, 'root must be owner on sockA');
    assert.equal(await isOwnerMod(rootJid, sockB), true, 'root must be owner on sockB');
    assert.equal(await isOwnerMod(ownerAJid, sockA), true, 'owner A must be owner on own sockA');
    assert.equal(await isOwnerMod(ownerBJid, sockB), true, 'owner B must be owner on own sockB');
    assert.equal(await isOwnerMod(ownerAJid, sockB), false, 'owner A must NOT be owner on sockB');
    assert.equal(await isOwnerMod(ownerBJid, sockA), false, 'owner B must NOT be owner on sockA');
    assert.equal(await isOwnerMod(ownerAJid, sockPrimary), false, 'owner A must NOT be owner on primary sock');
    assert.equal(await isOwnerMod(strangerJid, sockA), false, 'stranger must NOT be owner on any sock');
});
