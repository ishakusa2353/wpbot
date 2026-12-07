'use strict';
/**
 * Maya M4 — XLICON adapt: .logger — ইনকামিং মেসেজ লগ চালু/বন্ধ করো।
 * XLICON উৎস: plugins/logger.js — XLICON-এ `active` ফ্ল্যাগ in-memory ছিল আর
 * প্রতিবার চালু করলে নতুন করে messages.upsert লিসেনার বসতো (লিকের ঝুঁকি);
 * Maya-তে অন/অফ lib/mayaLogger.js-এ স্থায়ীভাবে সংরক্ষিত হয়, লগ
 * data/maya-logger.jsonl-এ সীমাবদ্ধ আকারে (512KB, rotation-সহ) জমা হয়।
 * ব্যবহার: .logger on / off / status / recent [সংখ্যা]।
 * নোট: ইনকামিং মেসেজ ধরে লগে লেখার হুক main.js-ওয়্যারিংয়ের কাজ (M4-বাইরে);
 * এই কমান্ড শুধু টগল + সাম্প্রতিক লগ দেখায়।
 * Tier-0 (শুধু ওনার — লগে অন্যের মেসেজ থাকে)। চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const mayaLogger = (() => { try { return require('../lib/mayaLogger'); } catch { return null; } })();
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
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(getSender(message)) === root;
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const USAGE = 'ব্যবহার:\n• `.logger on` — মেসেজ লগ চালু\n• `.logger off` — বন্ধ\n• `.logger status` — অবস্থা\n• `.logger recent [সংখ্যা]` — সাম্প্রতিক লগ';

async function loggerCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.logger` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        if (!mayaLogger) {
            await reply(sock, chatId, message, fmt('error', 'লগার মডিউল লোড করা যায়নি।'));
            return;
        }
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        if (sub === 'on' || sub === 'enable') {
            mayaLogger.setEnabled(true);
            await reply(sock, chatId, message, fmt('success', 'মেসেজ লগার চালু হয়েছে।\nলগ ফাইল: data/maya-logger.jsonl (সর্বোচ্চ 512KB)'));
            return;
        }
        if (sub === 'off' || sub === 'disable') {
            mayaLogger.setEnabled(false);
            await reply(sock, chatId, message, fmt('success', 'মেসেজ লগার বন্ধ করা হয়েছে।'));
            return;
        }
        if (sub === 'recent') {
            const n = Math.max(1, Math.min(20, Number(args[1]) || 5));
            const recent = mayaLogger.getRecent(n);
            if (recent.length === 0) {
                await reply(sock, chatId, message, fmt('info', 'সাম্প্রতিক লগ খালি।'));
                return;
            }
            const lines = ['📋 *সাম্প্রতিক লগ* (' + recent.length + 'টি)', ''];
            for (const e of recent) {
                const time = new Date(e.ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' });
                lines.push('• [' + time + '] ' + (e.from || '?') + ' (' + (e.type || '?') + '): ' + (e.text || '').slice(0, 80));
            }
            await reply(sock, chatId, message, fmt('info', lines.join('\n')));
            return;
        }
        const enabled = mayaLogger.isEnabled();
        const recentCount = mayaLogger.getRecent(1).length;
        await reply(sock, chatId, message, fmt('info', '📋 *মেসেজ লগার*\n• অবস্থা: ' + (enabled ? '🟢 চালু' : '⚪ বন্ধ') + '\n• এই সেশনে লগ: ' + recentCount + 'টি\n\n' + USAGE));
    } catch (error) {
        console.error('Error in logger command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('logger')));
    }
}

module.exports = loggerCommand;
