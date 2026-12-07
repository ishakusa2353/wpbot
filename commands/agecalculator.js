'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .agecalculator — জন্মতারিখ থেকে বয়সের হিসাব।
 * XLICON উৎস: plugins/agecalculator.js — নিজস্ব গণিত (কোনো API নয়), শেল নতুন।
 * ফরম্যাট: dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd, yyyy/mm/dd।
 * dd/mm/yyyy-কে প্রাধান্য দেওয়া হয় (বাংলাদেশের প্রচলিত ফরম্যাট); প্রথম সংখ্যা
 * 12-এর বেশি হলে সেটা দিন ধরা হয়, দ্বিতীয় সংখ্যা 12-এর বেশি হলে মাস/দিন উল্টো।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

function parseDate(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    const parts = raw.split(/[/.-]/).map((p) => p.trim());
    if (parts.length !== 3) return null;
    let y; let m; let d;
    if (parts[0].length === 4) {
        y = Number(parts[0]); m = Number(parts[1]); d = Number(parts[2]);
    } else if (Number(parts[0]) > 12) {
        d = Number(parts[0]); m = Number(parts[1]); y = Number(parts[2]);
    } else if (Number(parts[1]) > 12) {
        m = Number(parts[0]); d = Number(parts[1]); y = Number(parts[2]);
    } else {
        d = Number(parts[0]); m = Number(parts[1]); y = Number(parts[2]);
    }
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
    return date;
}

function calculateAge(dob, now) {
    if (!(dob instanceof Date) || isNaN(dob.getTime())) return null;
    if (!(now instanceof Date) || isNaN(now.getTime())) return null;
    if (dob.getTime() > now.getTime()) return null;
    let years = now.getUTCFullYear() - dob.getUTCFullYear();
    let months = now.getUTCMonth() - dob.getUTCMonth();
    let days = now.getUTCDate() - dob.getUTCDate();
    if (days < 0) {
        months -= 1;
        const prevMonthDays = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).getUTCDate();
        days += prevMonthDays;
    }
    if (months < 0) {
        years -= 1;
        months += 12;
    }
    const totalMs = now.getTime() - dob.getTime();
    const totalDays = Math.floor(totalMs / 86400000);
    return {
        years,
        months,
        days,
        totalDays,
        totalWeeks: Math.floor(totalDays / 7),
        totalHours: Math.floor(totalMs / 3600000),
        totalMinutes: Math.floor(totalMs / 60000),
        totalSeconds: Math.floor(totalMs / 1000)
    };
}

async function agecalculatorCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const input = String(args[0] || '').trim();
        if (!input) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.agecalculator 15/08/2010`\nফরম্যাট: dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd'));
            return;
        }
        const dob = parseDate(input);
        if (!dob) {
            await reply(sock, chatId, message, fmt('warn', 'তারিখটি বোঝা যায়নি।\nব্যবহার: `.agecalculator 15/08/2010` (dd/mm/yyyy)'));
            return;
        }
        const now = new Date();
        const age = calculateAge(dob, now);
        if (!age) {
            await reply(sock, chatId, message, fmt('warn', 'জন্মতারিখ ভবিষ্যতের হতে পারে না।'));
            return;
        }
        const text = [
            '🎂 *বয়সের হিসাব*',
            '• জন্মতারিখ: ' + dob.toISOString().slice(0, 10),
            '• বয়স: ' + age.years + ' বছর, ' + age.months + ' মাস, ' + age.days + ' দিন',
            '• মোট: ' + age.totalDays.toLocaleString('en-US') + ' দিন • ' + age.totalWeeks.toLocaleString('en-US') + ' সপ্তাহ',
            '• মোট: ' + age.totalHours.toLocaleString('en-US') + ' ঘণ্টা • ' + age.totalMinutes.toLocaleString('en-US') + ' মিনিট',
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in agecalculator command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('agecalculator')));
    }
}

agecalculatorCommand.parseDate = parseDate;
agecalculatorCommand.calculateAge = calculateAge;
module.exports = agecalculatorCommand;
