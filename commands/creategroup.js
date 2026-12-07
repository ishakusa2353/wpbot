'use strict';
/**
 * Maya M7 — .creategroup — নতুন WhatsApp গ্রুপ তৈরি করা (শুধু বস)।
 * ধারণা: neoxr/neoxr-bot (MIT) — creategroup। sock.groupCreate।
 * ব্যবহার: .creategroup গ্রুপের নাম | 01XXXXXXXXX, 01YYYYYYYYY
 * (কমপক্ষে ১ জন সদস্য দিতে হবে — WhatsApp-এর নিয়ম।)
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
function getRawArgs(message, argsText) {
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
// "নাম | 01XXX, 01YYY" → { subject, participants: [jid...] } | { error }
function parseCreateGroupInput(raw) {
    const parts = String(raw || '').split('|').map((p) => p.trim());
    const subject = parts[0] || '';
    if (!subject) return { error: 'ব্যবহার: `.creategroup গ্রুপের নাম | 01XXXXXXXXX, 01YYYYYYYYY`' };
    if (subject.length > 100) return { error: 'গ্রুপের নাম ১০০ অক্ষরের মধ্যে রাখুন।' };
    const nums = (parts[1] || '').split(/[,\s]+/).map((n) => normalizeDigits(n)).filter(Boolean);
    const participants = [...new Set(nums)].map((n) => n + '@s.whatsapp.net');
    if (!participants.length) return { error: 'কমপক্ষে ১ জন সদস্যের নম্বর দিন: `.creategroup নাম | 01XXXXXXXXX`' };
    if (participants.length > 50) return { error: 'একবারে সর্বোচ্চ ৫০ জন সদস্য দেওয়া যায়।' };
    return { subject, participants };
}

async function creategroupCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', 'এই কমান্ড শুধু বস ব্যবহার করতে পারবেন।'));
            return;
        }
        const parsed = parseCreateGroupInput(getRawArgs(message, argsText));
        if (parsed.error) {
            await reply(sock, chatId, message, fmt('warn', parsed.error));
            return;
        }
        let created = null;
        try {
            created = await sock.groupCreate(parsed.subject, parsed.participants);
        } catch {
            created = null;
        }
        if (!created || !created.id) {
            await reply(sock, chatId, message, fmt('error', 'গ্রুপ তৈরি করা যায়নি — সদস্যের নম্বর/প্রাইভেসি যাচাই করুন।'));
            return;
        }
        let linkLine = '';
        try {
            const code = await sock.groupInviteCode(created.id);
            if (code) linkLine = `\nলিংক: https://chat.whatsapp.com/${code}`;
        } catch {}
        await reply(sock, chatId, message, fmt('success', `গ্রুপ তৈরি হয়েছে: ${parsed.subject}\nগ্রুপ ID: ${created.id}${linkLine}`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'গ্রুপ তৈরি করতে সমস্যা হয়েছে।')); } catch {}
    }
}

creategroupCommand.meta = {
    name: 'creategroup',
    aliases: ['newgroup'],
    category: 'owner',
    descBengali: 'নতুন WhatsApp গ্রুপ তৈরি করা (শুধু বস)।',
    usage: '.creategroup নাম | 01XXXXXXXXX, 01YYYYYYYYY',
    perm: 'owner'
};
creategroupCommand.parseCreateGroupInput = parseCreateGroupInput;

module.exports = creategroupCommand;
