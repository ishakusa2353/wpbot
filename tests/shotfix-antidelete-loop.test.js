'use strict';
/**
 * SHOTFIX-H(3) — Antidelete লুপ প্রমাণ: enable → incoming message →
 * revoke → Self-Chat (বটের নিজের JID) রিপোর্ট। এনাবল করার আগের
 * মেসেজ ধরা পড়ে না (storeMessage শুধু এনাবলের পরের মেসেজ স্টোর করে)।
 * টগল ফাইল + স্টোর ফাইল আগের অবস্থায় ফেরত দেওয়া হয়।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const antidelete = require('../commands/antidelete');
const toggleStore = require('../lib/mayaToggleStore');

const BOT_JID = '8801869332798@s.whatsapp.net';
const SENDER_JID = '8801911111111@s.whatsapp.net';
const DELETER_JID = '8801733333333@s.whatsapp.net';
const GROUP = '120363000000000002@g.us';

const TOGGLES_PATH = path.join(__dirname, '..', 'data', 'tenants', 'root', 'toggles.json');
const STORE_PATH = path.join(__dirname, '..', 'data', 'antidelete-store.json');

function backupFile(p) {
    try { return fs.existsSync(p) ? fs.readFileSync(p) : null; } catch { return null; }
}
function restoreFile(p, backup) {
    try {
        if (backup === null) { if (fs.existsSync(p)) fs.unlinkSync(p); }
        else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, backup); }
    } catch {}
}

const sent = [];
function makeSock() {
    return {
        user: { id: '8801869332798:4@s.whatsapp.net' },
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent-' + sent.length } };
        },
        async groupMetadata() { return { id: GROUP, subject: 'Test Group', participants: [] }; }
    };
}
function incomingMsg(id, text, sender = SENDER_JID) {
    return {
        key: { remoteJid: GROUP, participant: sender, fromMe: false, id },
        message: { conversation: text }
    };
}
function revokeMsg(originalId, deleter = DELETER_JID) {
    return {
        key: { remoteJid: GROUP, participant: deleter, fromMe: false, id: 'revoke-1' },
        message: { protocolMessage: { key: { remoteJid: GROUP, id: originalId }, type: 0 } }
    };
}
function ownerCmdMsg() {
    return {
        key: { remoteJid: GROUP, participant: BOT_JID, fromMe: true, id: 'cmd-1' },
        message: { conversation: '.antidelete on' }
    };
}
function reports() {
    return sent.filter((s) => s.chatId === BOT_JID && typeof s.content.text === 'string' && s.content.text.includes('ANTIDELETE REPORT'));
}

test('antidelete loop: enable → incoming → revoke → Self-Chat রিপোর্ট; ডুপ্লিকেট revoke উপেক্ষিত', async () => {
    const togglesBackup = backupFile(TOGGLES_PATH);
    const storeBackup = backupFile(STORE_PATH);
    try {
        const sock = makeSock();
        sent.length = 0;

        // ১. নিশ্চিতভাবে বন্ধ অবস্থা থেকে শুরু।
        await toggleStore.setToggle('root', 'antidelete', false);
        assert.equal(toggleStore.resolveToggleSync('root', 'antidelete').value, false);

        // ২. এনাবলের আগে আসা মেসেজ স্টোর হয় না → revoke-এ রিপোর্ট নেই।
        await antidelete.storeMessage(sock, incomingMsg('shotfix-before-1', 'এনাবলের আগের মেসেজ'));
        await antidelete.handleMessageRevocation(sock, revokeMsg('shotfix-before-1'));
        assert.equal(reports().length, 0, 'এনাবলের আগের মেসেজের রিপোর্ট হবে না');

        // ৩. এনাবল (আসল কমান্ড-পথ)।
        await antidelete.handleAntideleteCommand(sock, GROUP, ownerCmdMsg(), 'on');
        assert.equal(toggleStore.resolveToggleSync('root', 'antidelete').value, true);
        assert.match(sent[sent.length - 1].content.text, /Antidelete enabled/);

        // ৪. এনাবলের পরে আসা মেসেজ স্টোর হয়।
        await antidelete.storeMessage(sock, incomingMsg('shotfix-after-1', 'গোপন মেসেজ ১২৩'));
        sent.length = 0;

        // ৫. revoke → Self-Chat (বটের নিজের JID) রিপোর্ট।
        await antidelete.handleMessageRevocation(sock, revokeMsg('shotfix-after-1'));
        assert.equal(reports().length, 1, 'ঠিক একটা রিপোর্ট Self-Chat-এ যায়');
        const report = reports()[0];
        assert.equal(report.chatId, BOT_JID, 'রিপোর্ট বটের নিজের JID-তে (Self-Chat)');
        assert.match(report.content.text, /গোপন মেসেজ ১২৩/, 'মুছে ফেলা মেসেজের কনটেন্ট রিপোর্টে আছে');
        assert.match(report.content.text, /8801911111111/, 'sender নম্বর আছে');
        assert.match(report.content.text, /8801733333333/, 'deleter নম্বর আছে');

        // ৬. একই revoke আবার এলে ডুপ্লিকেট রিপোর্ট নয়।
        await antidelete.handleMessageRevocation(sock, revokeMsg('shotfix-after-1'));
        assert.equal(reports().length, 1, 'ডুপ্লিকেট revoke উপেক্ষিত');
    } finally {
        try { await toggleStore.setToggle('root', 'antidelete', false); } catch {}
        restoreFile(TOGGLES_PATH, togglesBackup);
        restoreFile(STORE_PATH, storeBackup);
    }
});
