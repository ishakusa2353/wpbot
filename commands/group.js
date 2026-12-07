'use strict';
/**
 * Maya M4 — XLICON adapt: .group — গ্রুপ সেটিংসের একক হাব (তথ্য + নাম/বিবরণ/মিউট/রিসেট)।
 * XLICON উৎস: plugins/groupsettings.js — সাব-কমান্ডগুলো এক ফাইলে আনা হয়েছে।
 * groupmanage.js (নাম/বিবরণ/ছবি) ও close.js/open.js (মিউট) আলাদা আলাদা আছে,
 * কিন্তু এক জায়গায় সব সেটিংস দেখা/বদলানোর কোনো একক কমান্ড ছিল না — এটাই সেটা।
 * ব্যবহার: .group (তথ্য) • .group name <নাম> • .group desc <বিবরণ>
 * • .group mute / unmute • .group reset (ইনভাইট লিংক রিসেট)।
 * তথ্য দেখতে গ্রুপের যেকোনো সদস্য পারবে; বদলাতে Tier-1 (গ্রুপ অ্যাডমিন; ওনার-বাইপাস)।
 * Baileys-শুধু, চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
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
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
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
const USAGE = 'ব্যবহার:\n• `.group` — গ্রুপের তথ্য\n• `.group name <নতুন নাম>`\n• `.group desc <নতুন বিবরণ>`\n• `.group mute` / `.group unmute`\n• `.group reset` — ইনভাইট লিংক রিসেট';

async function groupCommand(sock, chatId, message, argsText) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await reply(sock, chatId, message, fmt('warn', MODERATION.gate.groupOnly));
            return;
        }
        const raw = getArgs(message, argsText);
        const firstSpace = raw.search(/\s/);
        const sub = (firstSpace === -1 ? raw : raw.slice(0, firstSpace)).toLowerCase();
        const rest = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim();

        if (!sub || sub === 'info') {
            let meta = null;
            try { meta = await sock.groupMetadata(chatId); } catch {}
            const text = [
                '👥 *গ্রুপ তথ্য*',
                '• নাম: ' + (meta?.subject || '—'),
                '• সদস্য: ' + (Array.isArray(meta?.participants) ? meta.participants.length : '—') + ' জন',
                '• অবস্থা: ' + (meta?.announce ? '🔇 মিউট (শুধু অ্যাডমিন লিখতে পারে)' : '🔊 খোলা'),
                '• বিবরণ: ' + (meta?.desc || '—'),
                '',
                USAGE
            ].join('\n');
            await reply(sock, chatId, message, fmt('info', text));
            return;
        }

        if (!await requireGroupAdmin(sock, chatId, message)) return;

        if (sub === 'name') {
            if (!rest) { await reply(sock, chatId, message, fmt('warn', 'নতুন নাম দাও।\n`.group name <নতুন নাম>`')); return; }
            await sock.groupUpdateSubject(chatId, rest.slice(0, 100));
            await reply(sock, chatId, message, fmt('success', 'গ্রুপের নাম বদলে দেওয়া হয়েছে: ' + rest.slice(0, 100)));
            return;
        }
        if (sub === 'desc' || sub === 'description') {
            if (!rest) { await reply(sock, chatId, message, fmt('warn', 'নতুন বিবরণ দাও।\n`.group desc <নতুন বিবরণ>`')); return; }
            await sock.groupUpdateDescription(chatId, rest.slice(0, 500));
            await reply(sock, chatId, message, fmt('success', 'গ্রুপের বিবরণ বদলে দেওয়া হয়েছে।'));
            return;
        }
        if (sub === 'mute' || sub === 'close') {
            await sock.groupSettingUpdate(chatId, 'announcement');
            await reply(sock, chatId, message, fmt('success', 'গ্রুপ মিউট করা হয়েছে — এখন শুধু অ্যাডমিনরা লিখতে পারবে।'));
            return;
        }
        if (sub === 'unmute' || sub === 'open') {
            await sock.groupSettingUpdate(chatId, 'not_announcement');
            await reply(sock, chatId, message, fmt('success', 'গ্রুপ খুলে দেওয়া হয়েছে — সবাই লিখতে পারবে।'));
            return;
        }
        if (sub === 'reset' || sub === 'resetlink') {
            const code = await sock.groupRevokeInvite(chatId);
            await reply(sock, chatId, message, fmt('success', 'ইনভাইট লিংক রিসেট করা হয়েছে।\nনতুন লিংক: https://chat.whatsapp.com/' + String(code || '')));
            return;
        }
        await reply(sock, chatId, message, fmt('warn', USAGE));
    } catch (error) {
        console.error('Error in group command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('group')));
    }
}

module.exports = groupCommand;
