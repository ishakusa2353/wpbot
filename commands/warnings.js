const fs = require('fs');
const path = require('path');
// U3-4 (F-02/M-01/M-07) — usage/সাফল্য-বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে।
const { MODERATION } = require('../lib/messageConfig');

const warningsFilePath = path.join(__dirname, '../data/warnings.json');

function loadWarnings() {
    if (!fs.existsSync(warningsFilePath)) {
        fs.writeFileSync(warningsFilePath, JSON.stringify({}), 'utf8');
    }
    const data = fs.readFileSync(warningsFilePath, 'utf8');
    return JSON.parse(data);
}

async function warningsCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, mentionedJidList) ছিল — রাউটার message
    // অবজেক্টকে mentionedJidList-এ বসাত, ফলে .length undefined হয়ে
    // সবসময় 0 warnings দেখাত। mentionedJidList এখন message-এর
    // contextInfo (mention, নইলে reply-করা ইউজার) থেকে নেওয়া হয়।
    // নোট: warn.js warnings[chatId][user] লেখে আর এই ফাইল
    // warnings[user] পড়ে — আগের অসঙ্গতি, এই ফিক্সের স্কোপের বাইরে।
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const mentionedJidList = Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length
        ? ctx.mentionedJid
        : (ctx.participant ? [ctx.participant] : []);
    const warnings = loadWarnings();

    if (mentionedJidList.length === 0) {
        await sock.sendMessage(chatId, { text: MODERATION.usage.checkWarnings });
        return;
    }

    const userToCheck = mentionedJidList[0];
    const warningCount = warnings[userToCheck] || 0;

    await sock.sendMessage(chatId, { text: MODERATION.success.warningsCount(warningCount) });
}

module.exports = warningsCommand;
