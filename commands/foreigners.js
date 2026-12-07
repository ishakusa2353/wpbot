'use strict';
/**
 * Maya M1 — FEE Groups adapt: .foreigners — বাংলাদেশি নয় এমন নম্বর খোঁজা/সরানো।
 * FEE উৎস: plugins/Groups/foreigners.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * দেশ-কোড রুট-ওনার নম্বর (settings.rootSuperOwner) থেকে নেওয়া — হার্ডকোড নয়।
 * অ্যাডমিনরা বাদ যায়; বট নিজে বাদ যায়। `.foreigners -x` = সবাইকে সরানো।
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
function homeCountryCode() {
    const root = normalizeDigits(settings.rootSuperOwner || '');
    return root ? root.slice(0, 3) : '880';
}
function participantJid(p) {
    return (p && (p.phoneNumber || p.id || p.lid)) || '';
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

async function foreignersCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const args = getArgs(message, argsText);
        const code = homeCountryCode();
        const meta = await sock.groupMetadata(chatId);
        const participants = (meta && meta.participants) || [];
        const botDigits = normalizeDigits(sock?.user?.id || '');
        const botLid = normalizeDigits(sock?.user?.lid || '');
        const foreign = participants
            .filter((p) => !p.admin)
            .map((p) => participantJid(p))
            .filter(Boolean)
            .filter((jid) => {
                const d = normalizeDigits(jid);
                if (!d || d === botDigits || d === botLid) return false;
                return !d.startsWith(code);
            });
        if (foreign.length === 0) {
            await reply(sock, chatId, message, fmt('success', 'কোনো বিদেশি নম্বর পাওয়া যায়নি — গ্রুপ পরিষ্কার।'));
            return;
        }
        if (args[0] === '-x') {
            await reply(sock, chatId, message, fmt('info', foreign.length + ' জন বিদেশি মেম্বারকে সরানো হচ্ছে…'));
            let removed = 0;
            for (let i = 0; i < foreign.length; i += 5) {
                try {
                    await sock.groupParticipantsUpdate(chatId, foreign.slice(i, i + 5), 'remove');
                    removed += foreign.slice(i, i + 5).length;
                } catch {}
            }
            await reply(sock, chatId, message, fmt('success', removed + ' জন বিদেশি মেম্বারকে সরানো হয়েছে।'));
            return;
        }
        const lines = foreign.map((jid, i) => (i + 1) + '. @' + jid.split('@')[0]).join('\n');
        await reply(sock, chatId, message, fmt('info', 'বিদেশি নম্বর পাওয়া গেছে (' + foreign.length + ' জন):\n' + lines + '\n\nসবাইকে সরাতে: .foreigners -x'), { mentions: foreign });
    } catch (error) {
        console.error('Error in foreigners command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('foreigners')));
    }
}

module.exports = foreignersCommand;
