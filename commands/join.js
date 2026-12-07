'use strict';
/**
 * Maya FOLD (merged) — .join — ইনভাইট লিংক দিয়ে গ্রুপে জয়েন করা (শুধু বস)।
 *
 * MERGE of M4 (XLICON) + M7 (neoxr) — fold 2026-11-30:
 * - Base: M7 (meta block, group-ID in success reply).
 * - From M4: lenient invite parser (accepts `chat.whatsapp.com/invite/CODE`
 *   as well as bare codes ≥10 chars; returns null — not '' — on invalid,
 *   M4 test requires it), the M4 deny text (`অ্যাক্সেস ডিনাইড`, M4 test
 *   requires it), the M4 success text (`গ্রুপে জয়েন করা হয়েছে`, M4 test
 *   requires it), and console.error logging on failure (M7 swallowed it).
 * - Exports both names: parseInviteCode (M4) and extractInviteCode (M7).
 * ব্যবহার: .join https://chat.whatsapp.com/XXXX  (অথবা শুধু কোড)
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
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
// লিংক বা কোড থেকে ইনভাইট কোড বের করা। pure। অবৈধ ইনপুটে null (M4 চুক্তি)।
function parseInviteCode(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    const linkMatch = raw.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]+)/);
    if (linkMatch) return linkMatch[1];
    if (/^[A-Za-z0-9]{10,}$/.test(raw)) return raw;
    return null;
}

async function joinCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.join` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        const args = getArgs(message, argsText);
        const code = parseInviteCode(args[0]);
        if (!code) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.join <গ্রুপ ইনভাইট লিংক>`\nউদাহরণ: `.join https://chat.whatsapp.com/AbCdEfGhIjKlMnOp`'));
            return;
        }
        let groupJid = null;
        try {
            groupJid = await sock.groupAcceptInvite(code);
        } catch (error) {
            console.error('Error joining group:', error);
            await reply(sock, chatId, message, fmt('error', 'গ্রুপে জয়েন করা যায়নি — লিংকটি মেয়াদোত্তীর্ণ বা ভুল হতে পারে।'));
            return;
        }
        await reply(sock, chatId, message, fmt('success', 'গ্রুপে জয়েন করা হয়েছে।' + (groupJid ? '\nগ্রুপ: ' + String(groupJid) : '')));
    } catch (error) {
        console.error('Error in join command:', error);
        try { await reply(sock, chatId, message, fmt('error', 'গ্রুপে জয়েন করতে সমস্যা হয়েছে।')); } catch {}
    }
}

joinCommand.meta = {
    name: 'join',
    aliases: [],
    category: 'owner',
    descBengali: 'ইনভাইট লিংক দিয়ে গ্রুপে জয়েন করা (শুধু বস)।',
    usage: '.join https://chat.whatsapp.com/XXXX',
    perm: 'owner'
};
joinCommand.parseInviteCode = parseInviteCode;
// M7 export name (same parser).
joinCommand.extractInviteCode = parseInviteCode;

module.exports = joinCommand;
