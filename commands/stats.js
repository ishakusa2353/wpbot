'use strict';
/**
 * Maya M3a — .stats — বটের লোকাল পরিসংখ্যান (uptime/RAM/প্ল্যাটফর্ম/কমান্ড-সংখ্যা)।
 * ব্যবহার: .stats
 * Maya-তে লাইভ .stats নেই (তাই নতুন ফাইল); কোনো নেটওয়ার্ক নয়।
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const S = require('../lib/origStore');

function fmtUptime(sec) {
    const s = Math.floor(sec);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const parts = [];
    if (d) parts.push(`${d} দিন`);
    if (h) parts.push(`${h} ঘণ্টা`);
    if (m) parts.push(`${m} মিনিট`);
    parts.push(`${s % 60} সেকেন্ড`);
    return parts.join(' ');
}

function fmtMB(bytes) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Pure: পরিসংখ্যান-সারি তৈরি (টেস্ট-সিম)। */
function buildStatsRows() {
    const mem = process.memoryUsage();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    let commandCount = 0;
    try {
        commandCount = fs.readdirSync(path.join(__dirname))
            .filter((f) => f.endsWith('.js')).length;
    } catch { /* ignore */ }
    let version = '—';
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
        if (pkg && pkg.version) version = String(pkg.version);
    } catch { /* ignore */ }

    return [
        '🤖 বট: Ishak Ai',
        `সংস্করণ: ${version}`,
        `চালু আছে: ${fmtUptime(process.uptime())}`,
        `সিস্টেম চালু: ${fmtUptime(os.uptime())}`,
        `প্ল্যাটফর্ম: ${os.platform()} ${os.arch()} — Node ${process.version}`,
        `বটের RAM: ${fmtMB(mem.rss)} (heap ${fmtMB(mem.heapUsed)})`,
        `সিস্টেম RAM: ${fmtMB(totalMem - freeMem)} / ${fmtMB(totalMem)} ব্যবহৃত`,
        `কমান্ড ফাইল: ${commandCount}টি`,
    ];
}

async function statsCommand(sock, chatId, message) {
    try {
        await S.reply(sock, chatId, message, S.card('📊 বটের পরিসংখ্যান', buildStatsRows()));
    } catch (e) {
        console.error('[stats] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'পরিসংখ্যান দেখাতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = statsCommand;
module.exports.buildStatsRows = buildStatsRows;
module.exports.fmtUptime = fmtUptime;
