'use strict';
/**
 * Maya M7 — .groups — বট যেসব গ্রুপে আছে তার তালিকা (শুধু বস)।
 * ধারণা: neoxr/neoxr-bot (MIT) — groups। sock.groupFetchAllParticipating।
 * চাবি লাগে না। তালিকা ৫০-এ ক্যাপ করা (মেসেজ-সাইজ সীমা)।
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

async function groupsCommand(sock, chatId, message) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', 'এই কমান্ড শুধু বস ব্যবহার করতে পারবেন।'));
            return;
        }
        let all = {};
        try {
            all = await sock.groupFetchAllParticipating();
        } catch {
            all = {};
        }
        const entries = Object.values(all || {});
        if (!entries.length) {
            await reply(sock, chatId, message, fmt('info', 'বট এখন কোনো গ্রুপে নেই।'));
            return;
        }
        const total = entries.length;
        const shown = entries.slice(0, 50);
        const lines = shown.map((g, i) => {
            const name = String(g.subject || 'নামহীন গ্রুপ');
            const count = Array.isArray(g.participants) ? g.participants.length : 0;
            return `${i + 1}. ${name} — ${count} জন`;
        });
        const tail = total > shown.length ? `\n…আরও ${total - shown.length}টি গ্রুপ আছে।` : '';
        await reply(sock, chatId, message, fmt('info', `বট আছে ${total}টি গ্রুপে:\n${lines.join('\n')}${tail}`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'গ্রুপের তালিকা আনতে সমস্যা হয়েছে।')); } catch {}
    }
}

groupsCommand.meta = {
    name: 'groups',
    aliases: ['grouplist'],
    category: 'owner',
    descBengali: 'বট যেসব গ্রুপে আছে তার তালিকা (শুধু বস)।',
    usage: '.groups',
    perm: 'owner'
};

module.exports = groupsCommand;
