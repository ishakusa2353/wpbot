'use strict';
/**
 * Maya FINAL DIRECTIVE §6 — D6-1 view-once diagnostics tests.
 *
 * S6_viewonce_diagnostics: arrival log holds booleans/metadata ONLY
 * (no key/byte/phone ever stored — secret-scan assertion); counters
 * (hasMediaKey/hasDirectPath/hasUrl x wrapper); 24h window rollover;
 * refresh counters; capture hook in lib/viewOnceVault; /health + .dash
 * wiring (source assertions).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const diag = require('../lib/viewOnceDiagnostics');
const vault = require('../lib/viewOnceVault');

const SECRET_MEDIA_KEY = 'aGVsbG8td29ybGQtc2VjcmV0LW1lZGlhLWtleS0xMjM0NTY3ODkw';
const SECRET_PHONE = '8801869332798';

test('arrival counters: hasMediaKey/hasDirectPath/hasUrl x wrapper + chat kind', () => {
    diag.resetForTests();
    diag.logArrival({ hasMediaKey: true, hasDirectPath: true, hasUrl: true, wrapper: 'viewOnceMessageV2', chatKind: 'dm' }, 1000000);
    diag.logArrival({ hasMediaKey: true, hasDirectPath: false, hasUrl: false, wrapper: 'viewOnceMessageV2', chatKind: 'group' }, 1000000);
    diag.logArrival({ hasMediaKey: false, hasDirectPath: false, hasUrl: false, wrapper: 'ephemeralMessage', chatKind: 'dm' }, 1000000);
    const d = diag.getDiagnostics(1000000);
    assert.equal(d.total, 3);
    assert.equal(d.hasMediaKey, 2);
    assert.equal(d.hasDirectPath, 1);
    assert.equal(d.hasUrl, 1);
    assert.equal(d.withNeither, 1);
    assert.equal(d.mediaKeyRate, 0.667);
    assert.equal(d.directPathRate, 0.333);
    assert.deepEqual(d.byWrapper, { viewOnceMessageV2: 2, ephemeralMessage: 1 });
    assert.deepEqual(d.byChatKind, { dm: 2, group: 1 });
    assert.equal(d.windowHours, 24);
    diag.resetForTests();
});

test('secret-scan: keys/bytes/phones passed to logArrival are NEVER stored', () => {
    diag.resetForTests();
    diag.logArrival({
        hasMediaKey: true, hasDirectPath: true, hasUrl: true,
        wrapper: 'viewOnceMessageV2', chatKind: 'dm',
        mediaKey: SECRET_MEDIA_KEY,
        directPath: '/secret/direct/path/12345',
        url: 'https://mmg.whatsapp.net/secret-token-abc',
        phone: SECRET_PHONE,
        senderJid: SECRET_PHONE + '@s.whatsapp.net',
        buffer: Buffer.from('secret-bytes-here'),
        caption: 'secret caption words'
    }, 1000000);
    const dump = JSON.stringify(diag.getDiagnostics(1000000));
    for (const secret of [SECRET_MEDIA_KEY, SECRET_PHONE, 'mmg.whatsapp.net', 'secret-token', 'secret-bytes', 'secret caption']) {
        assert.equal(dump.includes(secret), false, secret);
    }
    // The module must SAY the prohibition and must never DO spoofing:
    // no browser/OS/version field is ever assigned anywhere in it.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'viewOnceDiagnostics.js'), 'utf8');
    assert.match(src, /NO fake Android\/iOS OS spoof/);
    assert.doesNotMatch(src, /\b(browser|osVersion|deviceName|userAgent)\s*[:=]/);
    diag.resetForTests();
});

test('24h window rollover: counters reset, windowsCompleted +1, lastWindow kept', () => {
    diag.resetForTests(1000000);
    diag.logArrival({ hasMediaKey: true, hasDirectPath: true, hasUrl: false, wrapper: 'viewOnceMessageV2', chatKind: 'dm' }, 1000000);
    const before = diag.getDiagnostics(1000000);
    assert.equal(before.total, 1);
    assert.equal(before.windowsCompleted, 0);
    assert.equal(before.lastWindow, null);
    const after = diag.getDiagnostics(1000000 + diag.WINDOW_MS + 1000);
    assert.equal(after.total, 0);
    assert.equal(after.windowsCompleted, 1);
    assert.equal(after.lastWindow.total, 1);
    assert.equal(after.lastWindow.mediaKeyRate, 1);
    assert.equal(after.mediaKeyRate, null);
    diag.resetForTests();
});

test('refresh counters: attempts/ok/failed/byReason (ready for D6-2)', () => {
    diag.resetForTests();
    diag.logRefresh({ reason: '403', ok: true }, 1000000);
    diag.logRefresh({ reason: '410', ok: false }, 1000000);
    diag.logRefresh({ reason: '403', ok: true }, 1000000);
    const d = diag.getDiagnostics(1000000);
    assert.deepEqual(d.refreshes, { attempted: 3, ok: 2, failed: 1, byReason: { 403: 2, 410: 1 } });
    diag.resetForTests();
});

test('capture hook: viewOnceVault.captureIncomingViewOnce logs the arrival', () => {
    diag.resetForTests();
    const mek = {
        key: { id: 'vv-test-1', remoteJid: '8801000000000@s.whatsapp.net', fromMe: false },
        messageTimestamp: Math.floor(Date.now() / 1000) - 5,
        message: {
            viewOnceMessageV2: {
                message: {
                    imageMessage: {
                        viewOnce: true,
                        mediaKey: Buffer.from('fake-key-32-bytes-0123456789abcdef'),
                        directPath: '/fake/direct/path',
                        url: 'https://mmg.whatsapp.net/fake',
                        mimetype: 'image/jpeg'
                    }
                }
            }
        }
    };
    assert.equal(vault.captureIncomingViewOnce(null, mek), true);
    const d = diag.getDiagnostics();
    assert.equal(d.total, 1);
    assert.equal(d.hasMediaKey, 1);
    assert.equal(d.hasDirectPath, 1);
    assert.equal(d.hasUrl, 1);
    assert.equal(d.byWrapper.viewOnceMessageV2, 1);
    // A stripped view-once (no media node) still logs, all-false.
    const stripped = {
        key: { id: 'vv-test-2', remoteJid: '8801000000000-123456@g.us', fromMe: false },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } }
    };
    assert.equal(vault.captureIncomingViewOnce(null, stripped), true);
    const d2 = diag.getDiagnostics();
    assert.equal(d2.total, 2);
    assert.equal(d2.withNeither, 1);
    assert.equal(d2.byChatKind.group, 1);
    // Non-view-once messages are not logged.
    assert.equal(vault.captureIncomingViewOnce(null, {
        key: { id: 'plain-1', remoteJid: 'x@s.whatsapp.net' },
        message: { conversation: 'hello' }
    }), false);
    assert.equal(diag.getDiagnostics().total, 2);
    diag.resetForTests();
});

test('/health + .dash wiring: viewOnce aggregates exposed, nothing sensitive', () => {
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(indexSrc, /healthExtra\.viewOnce = \{/);
    assert.match(indexSrc, /getViewOnceDiagnostics/);
    assert.match(indexSrc, /mediaKeyRate/);
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    assert.match(mainSrc, /VV ডায়াগনস্টিক/);
    assert.match(mainSrc, /getViewOnceDiagnostics/);
    // The /health payload carries rates/counts only — no key/url/jid field.
    const healthBlock = indexSrc.slice(indexSrc.indexOf('healthExtra.viewOnce'), indexSrc.indexOf('healthExtra.viewOnce') + 600);
    assert.doesNotMatch(healthBlock, /mediaKey:|directPath:|url:|remoteJid/);
});
