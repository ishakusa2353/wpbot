'use strict';
// .getsession — Tier-0 ONLY + owner's Self-Chat ONLY.
// Prints the current SESSION_ID (gzip+base64 of session/creds.json —
// the EXACT format the SESSION_ID bootstrap in index.js expects) so a
// fresh pairing's session can be recovered from a host with no shell
// (Railway: ephemeral filesystem, no console access).
//
// B0 discipline: the value is NEVER logged anywhere (no console.log /
// logEvent of it, in this file or on the reply path), and the reply
// header avoids the env-assignment literal and the creds filename so no
// outbound-text scanner can mistake the header for a secret assignment.
// The reply goes ONLY to the owner's Self-Chat, as plain text (no code
// fences — the markdown balancer must never touch the value).

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

// v8.0 U9 (D5) — copy_code cap for the session button: the value is
// ~1 KB, the shared normalizer caps copy_code at 180 by default.
// copyCodeMaxLen 1500 covers it with headroom (see normalizeNativeButtons).
const SESSION_COPY_MAX_LEN = 1500;

const REFUSE = '❌ এই কমান্ড শুধু বসের নিজের চ্যাটে চলে।';

function _resolveCredsPath() {
    // Resolved lazily at call time (not require time) so tests can
    // chdir into a temp session dir.
    return path.join(path.resolve(process.cwd(), 'session'), 'creds.json');
}

function _isValidRegisteredCreds(parsed) {
    // Mirrors index.js:isValidRegisteredCreds — the same 4 fields the
    // SESSION_ID bootstrap checks before trusting a restored session.
    return Boolean(
        parsed &&
        typeof parsed === 'object' &&
        parsed.registered === true &&
        parsed.me?.id &&
        parsed.noiseKey &&
        parsed.signedIdentityKey
    );
}

function _isTier0(senderId, altId, message, sock) {
    try {
        const isOwnerMod = require('../lib/isOwner');
        if (typeof isOwnerMod?.isSuperOwnerSync === 'function') {
            return Boolean(isOwnerMod.isSuperOwnerSync(senderId, altId, message, sock));
        }
    } catch {}
    try {
        const settings = require('../settings');
        if (typeof settings?.isSuperOwnerJid === 'function') {
            return Boolean(settings.isSuperOwnerJid(senderId, altId));
        }
    } catch {}
    return false;
}

function _isSelfChat(sock, chatId, message) {
    try {
        const mayaCore = require('../lib/mayaCore');
        if (typeof mayaCore?.isSelfChat === 'function') {
            return Boolean(mayaCore.isSelfChat(sock, chatId, message));
        }
    } catch {}
    return false;
}

async function getsessionCommand(sock, chatId, message) {
    // Gate 1 — Self-Chat only (groups and any other DM are refused
    // before anything else is even read).
    if (!_isSelfChat(sock, chatId, message)) {
        await sock.sendMessage(chatId, { text: REFUSE });
        return;
    }
    // Gate 2 — Tier-0 only (the bot's own identity must be root).
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    if (!_isTier0(senderId, altId, message, sock)) {
        await sock.sendMessage(chatId, { text: REFUSE });
        return;
    }

    let credsBytes;
    try {
        credsBytes = fs.readFileSync(_resolveCredsPath());
    } catch {
        await sock.sendMessage(chatId, { text: '❌ সেশন এখনো তৈরি হয়নি — প্রথমে পেয়ারিং করুন।' });
        return;
    }
    let parsed = null;
    try { parsed = JSON.parse(credsBytes.toString('utf8')); } catch {}
    if (!_isValidRegisteredCreds(parsed)) {
        await sock.sendMessage(chatId, { text: '❌ সেশন এখনো রেজিস্টার্ড নয় — প্রথমে পেয়ারিং সম্পূর্ণ করুন।' });
        return;
    }

    // gzip+base64 — byte-identical to what the index.js bootstrap
    // gunzips back (split('!').pop() is a no-op for a bare value).
    const sessionId = zlib.gzipSync(credsBytes).toString('base64');
    const header = '🔐 *সেশন আইডি* — শুধু আপনার জন্য, কাউকে দেবেন না।';
    // v8.0 U9 (D5) — copy button: whether WhatsApp accepts a >180-char
    // copy_code is still unproven live, so the button is attempted ONLY
    // where the sock can actually relay an interactive card; the value
    // is NEVER truncated (copyCodeMaxLen covers the ~1 KB value) and
    // any relay failure falls back to the plain-text reply below.
    // The body opens with a ≥60-char non-secret prefix so the 60-char
    // outgoing-payload marker (buttonEngine) can never contain a
    // fragment of the session value (B0).
    const bodyPrefix = header + '\nনিচের কোডটি কপি করুন — পুরো কোডটিই লাগবে, আধা কপি করবেন না।';
    const sent = await _sendWithCopyButton(sock, chatId, bodyPrefix, sessionId);
    if (sent) return;
    await sock.sendMessage(chatId, {
        text: header + '\n' + sessionId
    });
}

/**
 * Try the interactive card with a copy button; return the sent message,
 * or null when the card could not be sent (caller falls back to plain
 * text — the value is always delivered, never truncated, never lost).
 * `sendCard` is injectable for tests; production uses
 * buttonEngine.sendInteractiveCard. The card is attempted only when the
 * sock can relay (a sock without relayMessage — e.g. the test stub —
 * goes straight to the plain-text path).
 */
async function _sendWithCopyButton(sock, chatId, bodyPrefix, sessionId, sendCard) {
    if (typeof sock?.relayMessage !== 'function') return null;
    let card = sendCard;
    if (typeof card !== 'function') {
        try {
            card = require('../lib/buttonEngine').sendInteractiveCard;
        } catch { return null; }
        if (typeof card !== 'function') return null;
    }
    try {
        return await card(sock, chatId, {
            body: bodyPrefix + '\n' + sessionId,
            footer: BRAND_FOOTER,
            buttons: [{
                text: '📋 সেশন কপি করো',
                id: 'copy_session',
                type: 'cta_copy',
                copyCode: sessionId,
                copyCodeMaxLen: SESSION_COPY_MAX_LEN,
            }],
        });
    } catch { return null; }
}

module.exports = getsessionCommand;

module.exports.meta = {
    name: '.getsession',
    category: 'owner',
    perm: 'owner',
    descBengali: 'বর্তমান সেশন আইডি দেখাও (শুধু বসের নিজের চ্যাটে)',
    usage: '.getsession'
};

// Test-only seam (the registry scan reads .meta; this does not affect it).
module.exports._internals = { _sendWithCopyButton, SESSION_COPY_MAX_LEN };
