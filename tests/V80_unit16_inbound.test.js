'use strict';
/**
 * v8.0 U16 A1.8 — inbound-drop visibility (lib/inboundStats.js).
 *
 * Live 2026-12-03 18:21: MSk-এর `.apk lite` বটে পৌঁছায়নি — লগে কোনো
 * লাইন নেই, ১৭ সেকেন্ডের সম্পূর্ণ নীরবতা। এই মডিউলটি সেই নীরবতা
 * ভাঙে: ড্রপ গোনা হয়, সকেট-গ্যাপ মাপা হয়, `.dash`-এ দেখানো হয়।
 * ট্রান্সপোর্ট গ্যাপ নিজে ঠিক করা হয় না — visibility-ই লক্ষ্য।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const stats = require('../lib/inboundStats');

test.beforeEach(() => stats.resetForTests());

test('V80/U16-A1.8: received/dropped counters + hour bucket', () => {
    stats.recordReceived(Date.parse('2026-12-03T18:00:00Z'));
    stats.recordReceived(Date.parse('2026-12-03T18:30:00Z'));
    stats.recordDropped({ chatJid: '120363xxx@g.us', id: 'ABC123', type: 'undecryptable', nowMs: Date.parse('2026-12-03T18:31:00Z') });
    let s = stats.snapshot();
    assert.equal(s.hour.received, 2);
    assert.equal(s.hour.dropped, 1);
    assert.equal(s.total.received, 2);
    assert.equal(s.total.dropped, 1);
    // ঘণ্টা বদলালে hour-কাউন্ট রিসেট, total থাকে।
    stats.recordReceived(Date.parse('2026-12-03T19:00:00Z'));
    s = stats.snapshot();
    assert.equal(s.hour.received, 1);
    assert.equal(s.hour.dropped, 0);
    assert.equal(s.total.received, 3);
    assert.equal(s.total.dropped, 1);
});

test('V80/U16-A1.8: lastDrop — কনটেন্ট নয়, শুধু আইডি', () => {
    const d = stats.recordDropped({ chatJid: '8801xxx@s.whatsapp.net', id: 'MSG-9', nowMs: Date.parse('2026-12-03T18:16:28Z') });
    assert.equal(d.chatJid, '8801xxx@s.whatsapp.net');
    assert.equal(d.id, 'MSG-9');
    assert.equal(d.type, 'undecryptable');
    assert.equal(d.at, '2026-12-03T18:16:28.000Z');
    assert.ok(!('content' in d) && !('text' in d), 'ড্রপ-রেকর্ডে কনটেন্ট থাকবে না');
    assert.deepEqual(stats.snapshot().lastDrop, d);
});

test('V80/U16-A1.8: socket gap — disconnect/reconnect সেকেন্ড মাপে', () => {
    const t0 = Date.parse('2026-12-03T18:18:30Z');
    stats.recordDisconnect(t0);
    const seconds = stats.recordReconnect(t0 + 17000);
    assert.equal(seconds, 17, '১৭ সেকেন্ডের নীরবতা 17 হিসেবে মাপা উচিত');
    const s = stats.snapshot();
    assert.equal(s.gaps.length, 1);
    assert.equal(s.lastGap.seconds, 17);
    assert.equal(s.lastGap.from, '2026-12-03T18:18:30.000Z');
    assert.equal(s.lastGap.to, '2026-12-03T18:18:47.000Z');
    // গ্যাপ ছাড়া reconnect → null।
    assert.equal(stats.recordReconnect(t0 + 20000), null);
});

test('V80/U16-A1.8: gaps capped at 10 (oldest dropped)', () => {
    const t0 = Date.parse('2026-12-03T00:00:00Z');
    for (let i = 0; i < 12; i++) {
        stats.recordDisconnect(t0 + i * 100000);
        stats.recordReconnect(t0 + i * 100000 + 1000);
    }
    const s = stats.snapshot();
    assert.equal(s.gaps.length, 10);
    assert.equal(s.gaps[0].from, new Date(t0 + 2 * 100000).toISOString(), 'প্রথম ২টি বাদ গেছে');
});

test('V80/U16-A1.8: resetForTests — সব শূন্য', () => {
    stats.recordReceived();
    stats.recordDropped({ chatJid: 'x', id: 'y' });
    stats.recordDisconnect();
    stats.recordReconnect(Date.now() + 1000);
    stats.resetForTests();
    const s = stats.snapshot();
    assert.deepEqual(s.total, { received: 0, dropped: 0 });
    assert.deepEqual(s.hour, { received: 0, dropped: 0 });
    assert.deepEqual(s.gaps, []);
    assert.equal(s.lastDrop, null);
    assert.equal(s.lastGap, null);
});
