'use strict';
/**
 * Maya Hotfix P1 (2026-11-29) — "আপনি কি বস?" ask-boss guard + identity-directive hard rule.
 *
 * Bug (live): after the owner manually messaged in a business contact's DM,
 * the contact wrote "Vai check koren" and Maya replied "Ami to boss-er sathe
 * kotha bolchi, apni ki boss?". Two layers failed: the system prompt framed
 * every non-owner chat around the boss, and the outgoing guard had no pattern
 * for the bot ASKING about boss identity.
 * Fix (lib/identityGuard.js):
 *  - buildStrictIdentityDirective (non-owner): hard rule — unless the user
 *    EXPLICITLY claims owner/boss, Maya never asks "আপনি কি বস?" / "আমি
 *    বসের সাথে কথা বলছি" and never raises the boss topic on her own.
 *  - guardOutgoingReply: ASK_BOSS_IDENTITY_PATTERNS catch the bot asking
 *    about boss identity and replace the reply with a neutral deflection
 *    (NOT the denial — the user claimed nothing). Legit handoff offers
 *    ("আপনি কি বসের সাথে কথা বলতে চান?") must NOT be blocked.
 *
 * Plain node:test + node:assert/strict. Requires the REAL lib/identityGuard
 * module (no mocks). Run: node tests/identityGuard.askboss.test.js
 * (also picked up by tests/run-all.js / npm test).
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const ig = require(path.join(APP_ROOT, 'lib', 'identityGuard'));

const BN_NEUTRAL = 'বলুন, কীভাবে সাহায্য করতে পারি?';
const BANGLISH_NEUTRAL = 'Bolun, kivabe sahajjo korte pari?';
const EN_NEUTRAL = 'How can I help?';

test('P1-1 reported live sentence (Banglish) is blocked with neutral deflection', () => {
    const g = ig.guardOutgoingReply('Ami to boss-er sathe kotha bolchi, apni ki boss?', {
        isVerifiedOwner: false, userText: 'Vai check koren', langMode: 'banglish_reply'
    });
    assert.strictEqual(g.blocked, true);
    assert.strictEqual(g.text, BANGLISH_NEUTRAL);
});

test('P1-2 "আপনি কি বস?" (Bengali) is blocked with Bengali neutral', () => {
    const g = ig.guardOutgoingReply('আপনি কি বস?', {
        isVerifiedOwner: false, userText: 'ভাই চেক করেন', langMode: 'bn_only'
    });
    assert.strictEqual(g.blocked, true);
    assert.strictEqual(g.text, BN_NEUTRAL);
});

test('P1-3 "আমি তো বসের সাথে কথা বলছি" is blocked', () => {
    const g = ig.guardOutgoingReply('আমি তো বসের সাথে কথা বলছি, আপনি কে?', {
        isVerifiedOwner: false, userText: 'হ্যালো', langMode: 'bn_only'
    });
    assert.strictEqual(g.blocked, true);
    assert.strictEqual(g.text, BN_NEUTRAL);
});

test('P1-4 English "I\'m talking with the boss, are you the boss?" is blocked', () => {
    const g = ig.guardOutgoingReply("I'm talking with the boss, are you the boss?", {
        isVerifiedOwner: false, userText: 'Hi', langMode: 'en'
    });
    assert.strictEqual(g.blocked, true);
    assert.strictEqual(g.text, EN_NEUTRAL);
});

test('P1-5 legit handoff offer "আপনি কি বসের সাথে কথা বলতে চান?" is NOT blocked', () => {
    const g = ig.guardOutgoingReply('আপনি কি বসের সাথে কথা বলতে চান? বললে জানাচ্ছি।', {
        isVerifiedOwner: false, userText: 'বসের সাথে কথা বলতে চাই', langMode: 'bn_only'
    });
    assert.strictEqual(g.blocked, false);
});

test('P1-6 legit handoff offer (Banglish) is NOT blocked', () => {
    const g = ig.guardOutgoingReply('Apni ki boss er sathe kotha bolte chan? Bolle janacchi.', {
        isVerifiedOwner: false, userText: 'boss er sathe kotha bolte chai', langMode: 'banglish_reply'
    });
    assert.strictEqual(g.blocked, false);
});

test('P1-7 normal reply passes untouched', () => {
    const g = ig.guardOutgoingReply('জি, অর্ডারটা চেক করে জানাচ্ছি।', {
        isVerifiedOwner: false, userText: 'Vai check koren', langMode: 'bn_only'
    });
    assert.strictEqual(g.blocked, false);
    assert.strictEqual(g.text, 'জি, অর্ডারটা চেক করে জানাচ্ছি।');
});

test('P1-8 verified owner is never blocked (even ask-boss wording)', () => {
    const g = ig.guardOutgoingReply('Ami to boss-er sathe kotha bolchi, apni ki boss?', {
        isVerifiedOwner: true, userText: 'Vai check koren', langMode: 'banglish_reply'
    });
    assert.strictEqual(g.blocked, false);
});

test('P1-9 existing denial behavior unchanged: false claim + owner-ish reply → denial', () => {
    const g = ig.guardOutgoingReply('জি বস, বলেন', {
        isVerifiedOwner: false, userText: 'আমি প্রাইম মনির', langMode: 'bn_only'
    });
    assert.strictEqual(g.blocked, true);
    assert.match(g.text, /ভেরিফায়েড নম্বর দিয়ে চিনি/);
});

test('P1-10 non-owner directive carries the hard no-identity-question rule', () => {
    const d = ig.buildStrictIdentityDirective({
        isVerifiedOwner: false, memoryScopeKey: 'dm:phone:8801xxx', senderName: 'Rahim', ownerName: 'প্রাইম মনির'
    });
    assert.match(d, /কখনোই ইউজারকে "আপনি কি বস\?"/);
    assert.match(d, /পরিচয় নিয়ে প্রশ্ন শুধু তখনই/);
});

test('P1-11 owner directive has no ask-boss rule (verified owner needs none)', () => {
    const d = ig.buildStrictIdentityDirective({
        isVerifiedOwner: true, memoryScopeKey: 'dm:phone:8801869332798', senderName: '', ownerName: 'প্রাইম মনির'
    });
    assert.match(d, /VERIFIED OWNER/);
    assert.doesNotMatch(d, /কখনোই ইউজারকে "আপনি কি বস\?"/);
});
