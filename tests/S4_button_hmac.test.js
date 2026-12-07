'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-4 button-HMAC reason tests.
 *
 * S4_button_hmac: every verify failure carries a one-line Bengali
 * reason (reasonBn); the nonce cache stays in-memory (replay blocked
 * within the process, nothing persisted to disk); buttonEngine records
 * the rejection for the caller (consumed on read); main.js surfaces it
 * as tokenRejection and replies the reason once (1:1 only).
 *
 * The secret file is redirected to a tmp path BEFORE requiring the
 * modules (the path is read at require time).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s4hm-'));
process.env.BUTTON_TOKEN_SECRET_FILE = path.join(TMP_ROOT, 'buttonTokenSecret.json');

const buttonToken = require('../lib/buttonToken');
const buttonEngine = require('../lib/buttonEngine');

const FULL_JID = '8801869332798@s.whatsapp.net';
const MOCK_SOCK = { user: { id: '8801869332798@s.whatsapp.net' } };

function b64url(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A token signed with an expiry already in the past (signButtonToken
// clamps ttlMs to >= 30s, so an expired token must be crafted).
function craftExpiredToken(id) {
    const payload = { id, exp: Date.now() - 1000, jid: '', t: '', n: crypto.randomBytes(6).toString('hex') };
    const payloadStr = b64url(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', buttonToken.getButtonTokenSecret()).update(payloadStr).digest('hex').slice(0, 24);
    return `${buttonToken.BUTTON_TOKEN_PREFIX}${payloadStr}.${sig}`;
}

function clickMessage(id, sock = MOCK_SOCK) {
    return {
        key: { remoteJid: FULL_JID },
        message: { interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) } } }
    };
}

function assertOneLineBn(reasonBn) {
    assert.equal(typeof reasonBn, 'string');
    assert.ok(reasonBn.length > 0, 'reasonBn must not be empty');
    assert.ok(!reasonBn.includes('\n'), 'reasonBn must be one line');
    assert.match(reasonBn, /[\u0980-\u09FF]/, 'reasonBn must be Bengali');
}

test('verify failures carry a one-line Bengali reasonBn (all codes)', () => {
    const cases = [];
    // expired (crafted)
    cases.push(['expired', buttonToken.verifyButtonToken(craftExpiredToken('.dash'), {})]);
    // bad_signature (flip the last sig char)
    const good = buttonToken.signButtonToken('.dash', {});
    cases.push(['bad_signature', buttonToken.verifyButtonToken(good.slice(0, -1) + (good.slice(-1) === '0' ? '1' : '0'), {})]);
    // malformed
    cases.push(['malformed', buttonToken.verifyButtonToken('HMX1.nodotshere', {})]);
    // not_a_token
    cases.push(['not_a_token', buttonToken.verifyButtonToken('.dash', {})]);
    // jid_mismatch
    const scoped = buttonToken.signButtonToken('.dash', { jidScope: FULL_JID });
    cases.push(['jid_mismatch', buttonToken.verifyButtonToken(scoped, { senderJid: '8801000000001@s.whatsapp.net' })]);
    // uid_mismatch (D2-4 scope still enforced)
    const uidTok = buttonToken.signButtonToken('.dash', { ownerUid: 'USR-001' });
    cases.push(['uid_mismatch', buttonToken.verifyButtonToken(uidTok, { ownerUid: 'USR-002' })]);
    // tenant_mismatch
    const tenTok = buttonToken.signButtonToken('.dash', { tenantId: '111' });
    cases.push(['tenant_mismatch', buttonToken.verifyButtonToken(tenTok, { tenantId: '222' })]);
    // replay (first verify ok, second is replay)
    const once = buttonToken.signButtonToken('.dash', {});
    const first = buttonToken.verifyButtonToken(once, {});
    assert.equal(first.ok, true);
    cases.push(['replay', buttonToken.verifyButtonToken(once, {})]);
    // verify_error (garbage payload that decodes but is not JSON)
    const garbage = `${buttonToken.BUTTON_TOKEN_PREFIX}${b64url('not json at all')}.` +
        crypto.createHmac('sha256', buttonToken.getButtonTokenSecret()).update(b64url('not json at all')).digest('hex').slice(0, 24);
    cases.push(['verify_error', buttonToken.verifyButtonToken(garbage, {})]);

    for (const [wantReason, res] of cases) {
        assert.equal(res.ok, false, `${wantReason} must fail`);
        assert.equal(res.reason, wantReason, `reason must be ${wantReason}`);
        assertOneLineBn(res.reasonBn);
    }
    // The map covers every reason code.
    for (const code of ['not_a_token', 'malformed', 'bad_signature', 'malformed_payload', 'expired', 'jid_mismatch', 'uid_mismatch', 'tenant_mismatch', 'replay', 'verify_error']) {
        assertOneLineBn(buttonToken.BUTTON_TOKEN_REASON_BN[code]);
    }
});

test('verify success is unchanged (no reasonBn) and UID scope still works', () => {
    const tok = buttonToken.signButtonToken('.delbot', { ownerUid: 'USR-001' });
    const ok = buttonToken.verifyButtonToken(tok, { ownerUid: 'USR-001' });
    assert.equal(ok.ok, true);
    assert.equal(ok.id, '.delbot');
    assert.equal(ok.ownerUid, 'USR-001');
    assert.equal('reasonBn' in ok, false);
    const plain = buttonToken.signButtonToken('.ping', {});
    assert.equal(buttonToken.verifyButtonToken(plain, {}).ok, true);
});

test('nonce cache is in-memory only: replay blocked, nothing persisted', () => {
    const tok = buttonToken.signButtonToken('.dash', {});
    assert.equal(buttonToken.verifyButtonToken(tok, {}).ok, true);
    const second = buttonToken.verifyButtonToken(tok, {});
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'replay');
    assertOneLineBn(second.reasonBn);
    // Only the secret file exists in the tmp dir — no nonce store.
    const files = fs.readdirSync(TMP_ROOT);
    assert.deepEqual(files, ['buttonTokenSecret.json']);
    // Source: the nonce cache is a Map, never written to disk.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'buttonToken.js'), 'utf8');
    assert.match(src, /const usedButtonNonces = new Map\(\)/);
    assert.doesNotMatch(src, /usedButtonNonces.*writeFile|writeFile.*usedButtonNonces/);
});

test('buttonEngine: rejected token records the reason; consumed on read', () => {
    const expired = craftExpiredToken('.delbot');
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(expired), MOCK_SOCK), '');
    const rej = buttonEngine.takeLastTokenRejection();
    assert.equal(rej.reason, 'expired');
    assertOneLineBn(rej.reasonBn);
    assert.equal(typeof rej.at, 'number');
    // Consumed: a second read is null.
    assert.equal(buttonEngine.takeLastTokenRejection(), null);

    // A good click leaves no rejection behind.
    const good = buttonToken.signButtonToken('.delbot', { jidScope: FULL_JID, tenantId: '8801869332798' });
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage(good), MOCK_SOCK), '.delbot');
    assert.equal(buttonEngine.takeLastTokenRejection(), null);

    // A plain (unsigned) button id is untouched and leaves no rejection.
    assert.equal(buttonEngine.extractInteractiveCommand(clickMessage('.dash'), MOCK_SOCK), '.dash');
    assert.equal(buttonEngine.takeLastTokenRejection(), null);
});

test('wiring: main.js surfaces tokenRejection and replies it once (1:1 only)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(src, /tokenRejection = typeof buttonEngine\?\.takeLastTokenRejection/);
    assert.match(src, /tokenRejection \}/); // extractTextAndMedia returns it
    assert.match(src, /if \(tokenRejection && !rawText && !isGroup\)/);
    assert.match(src, /tokenRejection\.reasonBn/);
    assert.match(src, /await safeSend\(sock, chatId, \{ text: tokenRejection\.reasonBn/);
    // buttonEngine exports the accessor.
    assert.equal(typeof buttonEngine.takeLastTokenRejection, 'function');
});
