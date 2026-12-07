'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M1 — FEE Groups adapt: .add — নম্বর দিয়ে গ্রুপে মেম্বার যোগ করা।
 * FEE উৎস: plugins/Groups/add.js (ESM) — লজিক নেওয়া, Maya শেল নতুন (CJS)।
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

async function addCommand(sock, chatId, message, argsText) {
    try {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const rawArgs = getArgs(message, argsText);
        const numbers = rawArgs
            .flatMap((a) => String(a).split(','))
            .map((v) => normalizeDigits(v))
            .filter((v) => v.length >= 10 && v.length <= 15)
            .slice(0, 10);
        if (numbers.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .add <নম্বর> — যেমন: .add 018XXXXXXXX বা .add 018XXXXXXXX, 019XXXXXXXX'));
            return;
        }
        let members = [];
        try {
            const meta = await sock.groupMetadata(chatId);
            members = (meta && meta.participants) || [];
        } catch { members = []; }
        const inGroup = new Set(members.map((p) => normalizeDigits(p.id || p.phoneNumber || p.lid || '')));
        const fresh = numbers.filter((n) => !inGroup.has(n));
        if (fresh.length === 0) {
            await reply(sock, chatId, message, fmt('info', 'এই নম্বরগুলো ইতিমধ্যে গ্রুপে আছে।'));
            return;
        }
        // WhatsApp-এ আছে কি না যাচাই (onWhatsApp না থাকলে যাচাই ছাড়াই চেষ্টা)।
        let candidates = fresh;
        if (typeof sock.onWhatsApp === 'function') {
            const checked = await Promise.all(fresh.map(async (n) => {
                try {
                    const res = await sock.onWhatsApp(n + '@s.whatsapp.net');
                    return { num: n, exists: Boolean(res && res[0] && res[0].exists) };
                } catch { return { num: n, exists: true }; }
            }));
            candidates = checked.filter((c) => c.exists).map((c) => c.num);
            const missing = checked.filter((c) => !c.exists).map((c) => c.num);
            if (missing.length > 0) {
                await reply(sock, chatId, message, fmt('warn', 'এই নম্বরগুলো WhatsApp-এ পাওয়া যায়নি: ' + missing.map((n) => '+' + n).join(', ')));
            }
        }
        if (candidates.length === 0) return;
        let inviteCode = '';
        try { inviteCode = await sock.groupInviteCode(chatId); } catch { inviteCode = ''; }
        const added = [];
        const failed = [];
        for (const num of candidates) {
            const jid = num + '@s.whatsapp.net';
            try {
                await sock.groupParticipantsUpdate(chatId, [jid], 'add');
                added.push(jid);
            } catch {
                failed.push(jid);
                // প্রাইভেসির কারণে যোগ করা না গেলে ইনভাইট লিংক DM-এ পাঠানো (FEE-আচরণ)।
                if (inviteCode) {
                    try {
                        await sock.sendMessage(jid, { text: 'Ishak Ai তোমাকে গ্রুপে যোগ করতে চেয়েছে, কিন্তু প্রাইভেসি সেটিংসের কারণে সরাসরি যোগ করা যায়নি।\n\nগ্রুপে যোগ দাও: https://chat.whatsapp.com/' + inviteCode + '\n\n' + BRAND_FOOTER_TEXT });
                    } catch {}
                }
            }
        }
        if (added.length > 0) {
            await reply(sock, chatId, message, fmt('success', 'গ্রুপে যোগ করা হয়েছে: ' + added.map((j) => '@' + j.split('@')[0]).join(', ')), { mentions: added });
        }
        if (failed.length > 0) {
            await reply(sock, chatId, message, fmt('warn', 'যোগ করা যায়নি (প্রাইভেসি/সেটিংস) — ইনভাইট লিংক পাঠানো হয়েছে: ' + failed.map((j) => '@' + j.split('@')[0]).join(', ')), { mentions: failed });
        }
    } catch (error) {
        console.error('Error in add command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('add')));
    }
}

module.exports = addCommand;
