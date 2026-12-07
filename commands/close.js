'use strict';
/**
 * Maya M1 — FEE Groups adapt: .close — গ্রুপ বন্ধ করা (শুধু অ্যাডমিন লিখতে পারবে)।
 * FEE উৎস: plugins/Groups/close.js + lib/groupTimers.js (ESM) — লজিক নেওয়া,
 * Maya শেল নতুন (CJS)। ঐচ্ছিক দেরি: .close 10m / 1h / 30s (সর্বোচ্চ 24h)।
 * Tier-1 (গ্রুপ অ্যাডমিন; ওনার-বাইপাস)। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌⏰]\s*/u, '');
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
async function requireGroupAdmin(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
        return false;
    }
    if (isOwnerSender(message)) return true;
    let r;
    try {
        r = await isAdmin(sock, chatId, getSender(message));
    } catch {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
        return false;
    }
    if (!r || !r.isBotAdmin) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin));
        return false;
    }
    if (!r.isSenderAdmin) {
        await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin));
        return false;
    }
    return true;
}

// দেরি-পার্সার: 30s / 10m / 1h / 2d / খালি সংখ্যা = সেকেন্ড। সর্বোচ্চ 24h।
function parseDelayMs(input) {
    const s = String(input || '').trim().toLowerCase();
    if (!s) return null;
    const m = s.match(/^(\d+)\s*(s|m|h|d)?$/);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    const unit = m[2] || 's';
    const mult = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
    const ms = n * mult;
    if (ms <= 0 || ms > 24 * 3600000) return null;
    return ms;
}
if (!global.__MAYA_GROUP_TIMERS__) global.__MAYA_GROUP_TIMERS__ = new Map();
const timers = global.__MAYA_GROUP_TIMERS__;
function clearScheduledClose(chatId) {
    const t = timers.get('close:' + chatId);
    if (t) { clearTimeout(t); timers.delete('close:' + chatId); return true; }
    return false;
}

async function closeCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const delayMs = parseDelayMs(args[0]);
        if (args[0] && delayMs === null) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .close [দেরি] — যেমন: .close 10m, .close 1h, .close 30s (সর্বোচ্চ 24h)।'));
            return;
        }
        if (delayMs !== null) {
            clearScheduledClose(chatId);
            const timer = setTimeout(async () => {
                timers.delete('close:' + chatId);
                try {
                    await sock.groupSettingUpdate(chatId, 'announcement');
                    await sock.sendMessage(chatId, { text: fmt('success', 'সময় হয়েছে — গ্রুপ বন্ধ করা হয়েছে। এখন শুধু অ্যাডমিনরা লিখতে পারবেন।') });
                } catch {}
            }, delayMs);
            if (timer && typeof timer.unref === 'function') timer.unref();
            timers.set('close:' + chatId, timer);
            await reply(sock, chatId, message, fmt('info', 'গ্রুপ ' + args[0] + ' পর বন্ধ হবে। এখনই বন্ধ করতে আবার .close লিখো।'));
            return;
        }
        clearScheduledClose(chatId);
        await sock.groupSettingUpdate(chatId, 'announcement');
        await reply(sock, chatId, message, fmt('success', 'গ্রুপ বন্ধ করা হয়েছে। এখন শুধু অ্যাডমিনরা লিখতে পারবেন।'));
    } catch (error) {
        console.error('Error in close command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('close')));
    }
}

closeCommand.parseDelayMs = parseDelayMs;
closeCommand.clearScheduledClose = clearScheduledClose;
module.exports = closeCommand;
