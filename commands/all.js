'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .all — গ্রুপের সবাইকে একসাথে ট্যাগ করো (নিজের বার্তাসহ)।
 * XLICON উৎস: plugins/tag_everyone.js — Baileys groupMentions + সব পার্টিসিপ্যান্ট
 * mentions; লজিক নেওয়া, শেল নতুন। tagall.js-এর সাথে পার্থক্য: tagall প্রত্যেক
 * @id আলাদা লাইনে সাজিয়ে পাঠায় ("Hello Everyone:" হেডারসহ); .all নিজের লেখা
 * একটিমাত্র বার্তা পাঠায় + সবাইকে সাইলেন্ট মেনশন করে + গ্রুপ-মেনশন দেয়।
 * ব্যবহার: .all [বার্তা] — বার্তা না দিলে ডিফল্ট বার্তা যায়।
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

async function allCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const custom = getArgs(message, argsText);
        let meta = null;
        try {
            meta = await sock.groupMetadata(chatId);
        } catch (error) {
            console.error('Error fetching group metadata for .all:', error);
        }
        const participants = Array.isArray(meta?.participants) ? meta.participants : [];
        const mentions = participants.map((p) => String(p.id || p)).filter(Boolean);
        if (mentions.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'গ্রুপের সদস্য তালিকা পাওয়া যায়নি।'));
            return;
        }
        const text = (custom || '📣 সবাইকে ট্যাগ করা হচ্ছে — দয়া করে দেখো।') + '\n\n' + BRAND_FOOTER_TEXT;
        const content = { text, mentions };
        if (meta && meta.subject) content.groupMentions = [{ groupJid: chatId, groupSubject: String(meta.subject) }];
        await sock.sendMessage(chatId, content, { quoted: message });
    } catch (error) {
        console.error('Error in all command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('all')));
    }
}

module.exports = allCommand;
