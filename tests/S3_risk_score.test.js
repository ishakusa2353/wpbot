'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-4 risk-score tests (SHADOW ONLY).
 *
 * S3_risk_score: weights raise the score; thresholds; shadow means
 * auto Safe Mode NEVER engages; alert fires once per crossing (dedup);
 * score release re-arms; open resets events but keeps flap signal.
 * The shadow window is 5–7 days only (approved rule).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const r = require('../lib/sessionRisk');

test('weights: 401/440/428/Bad MAC raise the score, capped at 100', () => {
    r._clearAll();
    const now = 1000000;
    assert.equal(r.getScore('s1', now), 0);
    r.recordEvent('s1', '401', now);
    assert.equal(r.getScore('s1', now), 25);
    r.recordEvent('s1', '440', now);
    assert.equal(r.getScore('s1', now), 40);
    r.recordEvent('s1', '428', now);
    assert.equal(r.getScore('s1', now), 50);
    r.recordEvent('s1', 'bad-mac', now);
    assert.equal(r.getScore('s1', now), 70);
    r.recordEvent('s1', '515', now);
    assert.equal(r.getScore('s1', now), 75);
    for (let i = 0; i < 5; i++) r.recordEvent('s1', 'capped', now);
    assert.equal(r.getScore('s1', now), 100); // clamped, never >100
    r._clearAll();
});

test('weights: unknown kinds are ignored, never throw', () => {
    r._clearAll();
    assert.equal(r.recordEvent('s1', 'nope'), false);
    assert.equal(r.recordEvent('s1', '401'), true);
    assert.equal(r.getScore('s1'), 25);
    r._clearAll();
});

test('shadow: score >= safeMode still NEVER enables auto Safe Mode in shadow', () => {
    r._clearAll();
    const now = 2000000;
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now); // 75 >= 70
    const ev = r.evaluate('s1', { now, safeMode: 70, alert: 85, autoSafeMode: true });
    assert.equal(ev.score, 75);
    assert.equal(ev.level, 'safe-mode');
    assert.equal(ev.inShadow, true);
    assert.equal(ev.shouldSafeMode, false); // shadow blocks it even with toggle on
    r._clearAll();
});

test('shadow: after the shadow period + toggle on, Safe Mode CAN engage', () => {
    r._clearAll();
    const now = 3000000;
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    const afterShadow = now + 8 * 24 * 60 * 60 * 1000; // past 7-day shadow
    const ev = r.evaluate('s1', { now: afterShadow, safeMode: 70, alert: 85, autoSafeMode: true, shadowDays: 7 });
    // Events are 24h-windowed, so the 8-day-old events expired: score is
    // flap-only (0) — re-record fresh events to prove the gate itself.
    assert.equal(ev.shouldSafeMode, false);
    assert.equal(ev.inShadow, false);
    r.recordEvent('s1', '401', afterShadow);
    r.recordEvent('s1', '401', afterShadow);
    r.recordEvent('s1', '401', afterShadow);
    const ev2 = r.evaluate('s1', { now: afterShadow, safeMode: 70, alert: 85, autoSafeMode: true, shadowDays: 7 });
    assert.equal(ev2.shouldSafeMode, true);
    const ev3 = r.evaluate('s1', { now: afterShadow, safeMode: 70, alert: 85, autoSafeMode: false, shadowDays: 7 });
    assert.equal(ev3.shouldSafeMode, false); // toggle off still blocks
    r._clearAll();
});

test('shadow: inShadow true within 5–7 days of first sight, false after', () => {
    r._clearAll();
    const now = 4000000;
    r.recordEvent('s1', '515', now);
    assert.equal(r.inShadow('s1', now + 4 * 24 * 60 * 60 * 1000, 7), true);
    assert.equal(r.inShadow('s1', now + 6 * 24 * 60 * 60 * 1000, 7), true);
    assert.equal(r.inShadow('s1', now + 8 * 24 * 60 * 60 * 1000, 7), false);
    assert.equal(r.inShadow('s1', now + 6 * 24 * 60 * 60 * 1000, 5), false); // 5-day shadow ends sooner
    assert.equal(r.inShadow('never-seen', now), true);
    r._clearAll();
});

test('alert: fires once per crossing, deduped, re-arms when score drops', () => {
    r._clearAll();
    const now = 5000000;
    for (let i = 0; i < 4; i++) r.recordEvent('s1', '401', now); // 100
    const e1 = r.evaluate('s1', { now, safeMode: 70, alert: 85 });
    assert.equal(e1.shouldAlert, true);
    const e2 = r.evaluate('s1', { now, safeMode: 70, alert: 85 });
    assert.equal(e2.shouldAlert, false); // deduped
    // Score drops below alert (24h later, events expired): re-arm.
    const later = now + 25 * 60 * 60 * 1000;
    const e3 = r.evaluate('s1', { now: later, safeMode: 70, alert: 85 });
    assert.equal(e3.score, 0);
    assert.equal(e3.shouldAlert, false);
    r.recordEvent('s1', '401', later);
    r.recordEvent('s1', '401', later);
    r.recordEvent('s1', '401', later);
    r.recordEvent('s1', '401', later);
    const e4 = r.evaluate('s1', { now: later, safeMode: 70, alert: 85 });
    assert.equal(e4.shouldAlert, true); // re-armed
    r._clearAll();
});

test('release: score falling below safeMode leaves safe-mode level', () => {
    r._clearAll();
    const now = 6000000;
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    assert.equal(r.evaluate('s1', { now }).level, 'safe-mode');
    const later = now + 25 * 60 * 60 * 1000;
    assert.equal(r.evaluate('s1', { now: later }).level, 'ok');
    assert.equal(r.evaluate('s1', { now: later }).score, 0);
    r._clearAll();
});

test('open reset: events cleared, flap signal kept', () => {
    r._clearAll();
    const now = 7000000;
    r.recordEvent('s1', '401', now);
    r.recordEvent('s1', '401', now);
    assert.equal(r.getScore('s1', now), 50);
    r.resetOnOpen('s1', now);
    assert.equal(r.getScore('s1', now), 6); // events gone, 1 open = +6 flap
    // Rapid reconnects still score via flap (5 opens in an hour = +30).
    for (let i = 0; i < 4; i++) r.resetOnOpen('s1', now + (i + 1) * 60000);
    assert.equal(r.getScore('s1', now + 5 * 60000), 30); // capped flap
    r._clearAll();
});

test('flap: opens older than 1h stop counting', () => {
    r._clearAll();
    const now = 8000000;
    r.resetOnOpen('s1', now);
    assert.equal(r.getScore('s1', now), 6);
    assert.equal(r.getScore('s1', now + 61 * 60 * 1000), 0);
    r._clearAll();
});

test('stats: getStats reports score/events/opens/firstSeen', () => {
    r._clearAll();
    const now = 9000000;
    r.recordEvent('s1', '440', now);
    r.resetOnOpen('s1', now);
    const st = r.getStats('s1', now);
    assert.equal(st.score, 6);
    assert.equal(st.events, 0);
    assert.equal(st.opensLastHour, 1);
    assert.equal(st.firstSeenAt, now);
    r._clearAll();
});

test('rule: the module never mentions a longer shadow window (approved: 5–7 days)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionRisk.js'), 'utf8');
    assert.ok(!/14\s*days/i.test(src), 'a longer shadow must not appear');
    assert.ok(!/১৪ দিন/.test(src), 'a longer shadow must not appear');
    assert.match(src, /SHADOW_DAYS_MAX = 7/);
    assert.match(src, /SHADOW_DAYS_MIN = 5/);
});

test('settings: session.risk knobs exist (safeMode 70, alert 85, shadowDays 7, autoSafeMode OFF)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /risk:\s*\{/);
    assert.match(src, /SESSION_RISK_SAFE_MODE',\s*70/);
    assert.match(src, /SESSION_RISK_ALERT',\s*85/);
    assert.match(src, /SESSION_RISK_SHADOW_DAYS',\s*7/);
    assert.match(src, /SESSION_RISK_AUTO_SAFE_MODE',\s*false/);
});

test('wiring: open branches reset risk; close handlers record disconnect kinds', () => {
    const sm = fs.readFileSync(path.join(__dirname, '..', 'lib', 'sessionManager.js'), 'utf8');
    const ix = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    assert.match(sm, /sessionRisk\?\.resetOnOpen\?\.\(cleanPhone/);
    assert.match(ix, /sessionRiskMod\?\.resetOnOpen\?\.\('root'/);
    assert.match(sm, /sessionRisk\?\.recordEvent\?\.\(cleanPhone/);
    assert.match(ix, /sessionRiskMod\?\.recordEvent\?\.\('root'/);
});
