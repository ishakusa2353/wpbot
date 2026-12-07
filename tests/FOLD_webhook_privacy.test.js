'use strict';
/**
 * FOLD — webhook `message.received` text DEFAULT OFF (Prime's decision 2026-11-30 17:27).
 *
 * Privacy: a `message.received` webhook payload carries METADATA ONLY
 * (chatId / sender / messageId / timestamp) unless the stored config
 * explicitly opts in with `includeMessageText: true`. Enforcement lives in
 * emit() itself, so no call-site — including the future main.js upsert hook
 * (M5 W4) — can leak message text by accident.
 */
const assert = require('node:assert');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-fold-webhook-'));
const mayaWebhook = require('../lib/mayaWebhook');

test('FOLD webhook: ডিফল্ট includeMessageText false', () => {
    assert.equal(mayaWebhook.DEFAULT_WEBHOOK_CONFIG.includeMessageText, false);
});

test('FOLD webhook: sanitizePayload — ডিফল্টে text ছাঁটা হয়, মেটাডাটা থাকে', () => {
    const payload = {
        chatId: '120363000000000001@g.us',
        sender: '8801711111111@s.whatsapp.net',
        messageId: 'MSG1',
        timestamp: 1234567890,
        text: 'গোপন কথা',
        caption: 'ছবির ক্যাপশন',
        body: 'body লেখা',
        quotedText: 'উদ্ধৃতি',
        extra: 'keep-me'
    };
    const clean = mayaWebhook.sanitizePayload('message.received', payload, {});
    assert.equal(clean.text, undefined);
    assert.equal(clean.caption, undefined);
    assert.equal(clean.body, undefined);
    assert.equal(clean.quotedText, undefined);
    assert.equal(clean.chatId, payload.chatId);
    assert.equal(clean.sender, payload.sender);
    assert.equal(clean.messageId, payload.messageId);
    assert.equal(clean.timestamp, payload.timestamp);
    assert.equal(clean.extra, 'keep-me');
    // explicit false behaves the same as missing
    assert.equal(mayaWebhook.sanitizePayload('message.received', payload, { includeMessageText: false }).text, undefined);
});

test('FOLD webhook: sanitizePayload — opt-in হলে text থাকে; অন্য ইভেন্টে ছাঁটা হয় না', () => {
    const payload = { chatId: 'c', text: 'গোপন কথা' };
    assert.equal(mayaWebhook.sanitizePayload('message.received', payload, { includeMessageText: true }).text, 'গোপন কথা');
    assert.equal(mayaWebhook.sanitizePayload('session.status', payload, {}).text, 'গোপন কথা');
});

test('FOLD webhook: buildMessageReceivedPayload — শুধু ৪টি মেটাডাটা ফিল্ড', () => {
    const out = mayaWebhook.buildMessageReceivedPayload({
        chatId: 'c', sender: 's', messageId: 'm', timestamp: 99, text: 'গোপন কথা', extra: 'x'
    });
    assert.deepEqual(Object.keys(out).sort(), ['chatId', 'messageId', 'sender', 'timestamp']);
    assert.equal(out.text, undefined);
});

test('FOLD webhook: emit — ডিফল্টে text ছাড়াই পাঠায় (end-to-end)', async () => {
    const base = path.join(TMP, 'wh-privacy');
    const store = mayaWebhook.createWebhookStore({ tenantId: 'wh-privacy', baseDir: base });
    store.addEndpoint('https://example.com/hook', ['message.received'], 'গোপনকি-123');
    store.setEnabled(true);
    assert.equal(store.getConfig().includeMessageText, false, 'stored config defaults to false');

    let capturedBody = null;
    const capturePost = async (url, body) => { capturedBody = body; return { ok: true, status: 200 }; };
    const payload = mayaWebhook.buildMessageReceivedPayload({
        chatId: '120363000000000001@g.us',
        sender: '8801711111111@s.whatsapp.net',
        messageId: 'MSG9',
        timestamp: 1234567890,
        text: 'গোপন কথা'
    });
    // A caller that (wrongly) attaches text must still not leak it.
    payload.text = 'গোপন কথা';
    const res = await mayaWebhook.emit(store, 'message.received', payload, { postFn: capturePost });
    assert.equal(res.delivered, 1);
    const sent = JSON.parse(capturedBody);
    assert.equal(sent.event, 'message.received');
    assert.equal(sent.data.text, undefined);
    assert.equal(sent.data.chatId, '120363000000000001@g.us');
    assert.equal(sent.data.sender, '8801711111111@s.whatsapp.net');
    assert.equal(sent.data.messageId, 'MSG9');
});
