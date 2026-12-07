'use strict';
/**
 * Maya FINAL DIRECTIVE §3 — D3-5 token-bucket tests (WARN-ONLY).
 *
 * S3_token_bucket: per-session bucket; jitter 450–1400ms; 428/440
 * spike -> 30s cooldown; cooldown expiry; Tier-0 admin/control
 * exempt; heavy AI/media only light anti-loop guard for Tier-0;
 * warn-only never blocks. Pure in-memory module.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rl = require('../lib/mayaRateLimit');

test('bucket: heavy sends consume tokens; empty bucket warns (warn-only still allows)', () => {
    rl._clearAll();
    const now = 1000000;
    for (let i = 0; i < 10; i++) {
        const r = rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 1, now });
        assert.equal(r.allowed, true);
        assert.equal(r.wouldBlock, false);
    }
    const empty = rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 1, now });
    assert.equal(empty.allowed, true); // warn-only: never blocks
    assert.equal(empty.wouldBlock, true);
    assert.equal(empty.warn, 'bucket-empty');
    rl._clearAll();
});

test('bucket: refill over time restores tokens', () => {
    rl._clearAll();
    const now = 2000000;
    for (let i = 0; i < 10; i++) rl.checkOutbound({ sessionId: 's1', kind: 'heavy-media', tier: 1, now });
    assert.equal(rl.checkOutbound({ sessionId: 's1', kind: 'heavy-media', tier: 1, now }).wouldBlock, true);
    const later = now + 3 * 2000; // 3 tokens refilled (1 per 2s)
    const r = rl.checkOutbound({ sessionId: 's1', kind: 'heavy-media', tier: 1, now: later });
    assert.equal(r.wouldBlock, false);
    assert.equal(rl.getStatus('s1', later).tokens, 2);
    rl._clearAll();
});

test('bucket: per-session isolation', () => {
    rl._clearAll();
    const now = 3000000;
    for (let i = 0; i < 10; i++) rl.checkOutbound({ sessionId: 'busy', kind: 'heavy-ai', tier: 1, now });
    assert.equal(rl.checkOutbound({ sessionId: 'busy', kind: 'heavy-ai', tier: 1, now }).wouldBlock, true);
    assert.equal(rl.checkOutbound({ sessionId: 'quiet', kind: 'heavy-ai', tier: 1, now }).wouldBlock, false);
    rl._clearAll();
});

test('bucket: light text never consumes tokens', () => {
    rl._clearAll();
    const now = 4000000;
    for (let i = 0; i < 50; i++) {
        const r = rl.checkOutbound({ sessionId: 's1', kind: 'text', tier: 1, now });
        assert.equal(r.wouldBlock, false);
        assert.equal(r.warn, null);
    }
    assert.equal(rl.getStatus('s1', now).tokens, null); // no bucket created
    rl._clearAll();
});

test('jitter: always within 450–1400ms', () => {
    for (let i = 0; i < 500; i++) {
        const j = rl.jitterMs();
        assert.ok(j >= 450 && j <= 1400, `jitter ${j} out of range`);
    }
    assert.equal(rl.JITTER_MIN_MS, 450);
    assert.equal(rl.JITTER_MAX_MS, 1400);
});

test('cooldown: 3 spikes in 60s -> 30s cooldown; heavy warns + wouldBlock', () => {
    rl._clearAll();
    const now = 5000000;
    assert.equal(rl.recordSpike('s1', '440', now).coolingDown, false);
    assert.equal(rl.recordSpike('s1', '428', now + 1000).coolingDown, false);
    const third = rl.recordSpike('s1', 'bad-mac', now + 2000);
    assert.equal(third.coolingDown, true);
    assert.equal(third.cooldownUntil, now + 2000 + 30000);
    assert.equal(rl.isCoolingDown('s1', now + 2000), true);
    const r = rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 1, now: now + 2000 });
    assert.equal(r.allowed, true); // warn-only
    assert.equal(r.wouldBlock, true);
    assert.equal(r.warn, 'cooling-down');
    assert.equal(r.delayMs, 30000);
    rl._clearAll();
});

test('cooldown: expires after 30s, sends flow again', () => {
    rl._clearAll();
    const now = 6000000;
    rl.recordSpike('s1', '440', now);
    rl.recordSpike('s1', '440', now + 1000);
    rl.recordSpike('s1', '440', now + 2000);
    assert.equal(rl.isCoolingDown('s1', now + 32000), false);
    const r = rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 1, now: now + 32000 });
    assert.equal(r.wouldBlock, false);
    rl._clearAll();
});

test('cooldown: old spikes outside 60s do not stack', () => {
    rl._clearAll();
    const now = 7000000;
    rl.recordSpike('s1', '440', now);
    rl.recordSpike('s1', '440', now + 1000);
    const third = rl.recordSpike('s1', '440', now + 61000); // first two expired
    assert.equal(third.coolingDown, false);
    assert.equal(third.spikes, 1);
    rl._clearAll();
});

test('cooldown: unknown spike kinds ignored', () => {
    rl._clearAll();
    assert.equal(rl.recordSpike('s1', '515', 8000000).coolingDown, false);
    assert.equal(rl.recordSpike('s1', '401', 8000000).coolingDown, false);
    rl._clearAll();
});

test('tier-0: admin/control commands fully exempt (approved Q12 rule)', () => {
    rl._clearAll();
    const now = 9000000;
    for (let i = 0; i < 30; i++) {
        const r = rl.checkOutbound({ sessionId: 's1', kind: 'admin', tier: 0, now });
        assert.equal(r.allowed, true);
        assert.equal(r.wouldBlock, false);
        assert.equal(r.warn, null);
        assert.equal(r.reason, 'tier0-exempt');
    }
    const c = rl.checkOutbound({ sessionId: 's1', kind: 'control', tier: 0, now });
    assert.equal(c.reason, 'tier0-exempt');
    rl._clearAll();
});

test('tier-0: heavy AI/media gets only the light anti-loop guard, never a bucket block', () => {
    rl._clearAll();
    const now = 10000000;
    for (let i = 0; i < 10; i++) rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 0, now });
    // Tier-0 heavy still consumes the bucket in warn-only mode (same
    // accounting), but the anti-loop guard is the only Tier-0 rule:
    const looped = [];
    for (let i = 0; i < 5; i++) looped.push(rl.checkOutbound({ sessionId: 's1', kind: 'heavy-ai', tier: 0, loopKey: '.ai hi', now }));
    assert.equal(looped[4].warn, 'loop-suspected: .ai hi x5 in 60s');
    assert.equal(looped[4].allowed, true); // warn-only: never blocks
    rl._clearAll();
});

test('loop guard: same loopKey 5x in 60s warns; different keys do not', () => {
    rl._clearAll();
    const now = 11000000;
    for (let i = 0; i < 4; i++) {
        assert.equal(rl.checkOutbound({ sessionId: 's1', kind: 'text', tier: 1, loopKey: '.ping', now }).warn, null);
    }
    const fifth = rl.checkOutbound({ sessionId: 's1', kind: 'text', tier: 1, loopKey: '.ping', now });
    assert.match(fifth.warn, /loop-suspected/);
    assert.equal(rl.checkOutbound({ sessionId: 's1', kind: 'text', tier: 1, loopKey: '.other', now }).warn, null);
    rl._clearAll();
});

test('settings: rateLimit.outbound knob exists, warn-only by default', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'settings.js'), 'utf8');
    assert.match(src, /rateLimit:\s*\{/);
    assert.match(src, /outbound:\s*\{/);
    assert.match(src, /RATE_LIMIT_WARN_ONLY',\s*true/);
    assert.match(src, /RATE_LIMIT_JITTER_MIN_MS',\s*450/);
    assert.match(src, /RATE_LIMIT_JITTER_MAX_MS',\s*1400/);
    assert.match(src, /RATE_LIMIT_COOLDOWN_MS',\s*30000/);
});

test('wiring: safeSend checks the limiter (warn-only) + router stage 8 stub calls it', () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaCore.js'), 'utf8');
    const router = fs.readFileSync(path.join(__dirname, '..', 'lib', 'mayaCommandRouter.js'), 'utf8');
    assert.match(core, /mayaRateLimit\.checkOutbound\(/);
    assert.match(core, /D3-5/);
    assert.match(router, /defaultRateLimitStage/);
    assert.match(router, /8: defaultRateLimitStage/);
    assert.match(router, /mayaRateLimit/);
});
