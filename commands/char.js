'use strict';
/**
 * Maya M7 — .char — প্রতি চ্যাটে মায়ার চরিত্র/ভূমিকা বদলানো।
 * ধারণা: FantoX/Atlas-MD (MIT) — switchable characters। চরিত্রগুলো Maya-native
 * (lib/mayaCharacters.js) — Atlas-এর চরিত্র নয়।
 * ব্যবহার: .char (তালিকা + বর্তমান) | .char study/shop/cricket/maya | .char off
 * স্টোর: lib/index userGroupData.json-এর `chatCharacters` কী।
 * ওয়্যারিং (মার্জ নোট M-2): chatbot.js:2120-এ buildMayaPrompt-এর পর
 * getCharacterPromptSuffix(chatId) যোগ করা হয় — এই কমান্ড শুধু পছন্দ সংরক্ষণ করে।
 * Tier: গ্রুপে অ্যাডমিন (ওনার-বাইপাস); DM-এ নিজের চ্যাট বলে সবাই। চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const mayaCharacters = require('../lib/mayaCharacters');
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
// গ্রুপে অ্যাডমিন-চেক (setwarncount-এর মতো); DM-এ নিজের চ্যাট বলে অনুমতি।
async function requireCharAdmin(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) return true;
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

async function charCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const active = mayaCharacters.getActiveCharacter(chatId);
        const activeChar = mayaCharacters.getCharacter(active);
        if (!args.length) {
            const lines = mayaCharacters.listCharacters().map((c) => {
                const mark = c.id === active ? '●' : '○';
                return `${mark} *${c.id}* — ${c.name}: ${c.desc}`;
            });
            const text = [
                fmt('info', 'Ishak Ai-এর চরিত্র'),
                '',
                `বর্তমান: *${activeChar ? activeChar.name : active}*`,
                '',
                ...lines,
                '',
                'বদলাতে: `.char study` / `.char shop` / `.char cricket`',
                'ডিফল্টে ফিরতে: `.char off`'
            ].join('\n');
            return reply(sock, chatId, message, text);
        }
        const choice = String(args[0] || '').trim().toLowerCase();
        if (!await requireCharAdmin(sock, chatId, message)) return;
        if (choice === 'off' || choice === 'default' || choice === 'maya') {
            mayaCharacters.clearActiveCharacter(chatId);
            return reply(sock, chatId, message, fmt('success', 'চরিত্র ডিফল্ট (Ishak Ai) করা হয়েছে।'));
        }
        const char = mayaCharacters.getCharacter(choice);
        if (!char) {
            const ids = mayaCharacters.listCharacters().map((c) => c.id).join(', ');
            return reply(sock, chatId, message, fmt('error', `অচেনা চরিত্র: ${choice}। উপলব্ধ: ${ids} (বন্ধ করতে: .char off)`));
        }
        mayaCharacters.setActiveCharacter(chatId, char.id);
        return reply(sock, chatId, message, fmt('success', `এই চ্যাটে Ishak Ai-এর চরিত্র এখন: ${char.name}।`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'চরিত্র বদলাতে সমস্যা হয়েছে।')); } catch {}
    }
}

charCommand.meta = {
    name: 'char',
    aliases: ['character'],
    category: 'smart',
    descBengali: 'এই চ্যাটে Ishak Ai-এর চরিত্র/ভূমিকা বদলানো (পড়ুয়া বন্ধু, দোকান সহকারী, ক্রিকেট ভক্ত)।',
    usage: '.char | .char study | .char shop | .char cricket | .char off',
    perm: 'group-admin-or-dm'
};

module.exports = charCommand;
