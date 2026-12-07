'use strict';
/**
 * Maya M1 — FEE Groups adapt: .groupmeta — গ্রুপের নাম/বর্ণনা/এডিট-লক বদলানো।
 * FEE উৎস: plugins/Groups/groupmeta.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * ব্যবহার: .groupmeta setgroupname <নতুন নাম> | setgroupdesc <বর্ণনা> |
 *          .groupmeta setgrouprestrict on|off
 * নোট: Maya-র পুরনো .setgdesc/.setgname/.setgpp শুধু usage-স্ট্রিং ছিল (dead) —
 * এই কমান্ড সেই কাজগুলোকে প্রথমবারের মতো লাইভ করে।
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
function usageText() {
    return 'ব্যবহার:\n• .groupmeta setgroupname <নতুন নাম>\n• .groupmeta setgroupdesc <বর্ণনা>\n• .groupmeta setgrouprestrict on|off';
}

async function groupmetaCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        const value = args.slice(1).join(' ').trim();
        if (sub === 'setgroupname') {
            if (!value) { await reply(sock, chatId, message, fmt('info', MODERATION.usage.setName)); return; }
            if (value.length > 100) { await reply(sock, chatId, message, fmt('error', 'গ্রুপের নাম ১০০ অক্ষরের বেশি হতে পারবে না।')); return; }
            await sock.groupUpdateSubject(chatId, value);
            await reply(sock, chatId, message, fmt('success', MODERATION.success.groupName + '\nনতুন নাম: ' + value));
            return;
        }
        if (sub === 'setgroupdesc') {
            if (!value) { await reply(sock, chatId, message, fmt('info', MODERATION.usage.setDesc)); return; }
            await sock.groupUpdateDescription(chatId, value);
            await reply(sock, chatId, message, fmt('success', MODERATION.success.groupDesc));
            return;
        }
        if (sub === 'setgrouprestrict') {
            const action = value.toLowerCase();
            if (action !== 'on' && action !== 'off') {
                await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .groupmeta setgrouprestrict on|off'));
                return;
            }
            await sock.groupSettingUpdate(chatId, action === 'on' ? 'locked' : 'unlocked');
            await reply(sock, chatId, message, fmt('success', action === 'on' ? 'গ্রুপ এডিট এখন শুধু অ্যাডমিনদের জন্য লক করা হয়েছে।' : 'গ্রুপ এডিট এখন সবার জন্য খোলা হয়েছে।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', usageText()));
    } catch (error) {
        console.error('Error in groupmeta command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('groupmeta')));
    }
}

module.exports = groupmetaCommand;
