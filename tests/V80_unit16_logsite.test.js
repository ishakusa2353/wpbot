'use strict';
/**
 * v8.0 U16 A3.7-11 — the failing call site for the [PLAY] / [apk] /
 * [VIDEO] error logs (lib/logSite.js). ONE `file:line`, never a full
 * stack: the log window had zero stack traces, so errors were
 * one-liners with no call site at all. Pure — no I/O, no network.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { callSite } = require('../lib/logSite');

test('V80/U16-A3.7-11: callSite returns this file:line, never its own frame', () => {
    const site = callSite();
    assert.match(site, /^V80_unit16_logsite\.test\.js:\d+$/);
    assert.ok(!site.includes('logSite'), 'the module skips its own frames');
});

test('V80/U16-A3.7-11: callSite from a nested helper still names the caller file', () => {
    function inner() { return callSite(); }
    const site = inner();
    assert.match(site, /^V80_unit16_logsite\.test\.js:\d+$/);
});

test('V80/U16-A3.7-11: callSite never throws and never returns a full stack', () => {
    const site = callSite();
    assert.equal(typeof site, 'string');
    assert.ok(!site.includes('\n'), 'one file:line, not a stack');
    assert.ok(!site.includes('at '), 'no stack frames');
});
