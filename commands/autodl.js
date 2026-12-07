'use strict';
/**
 * Maya M7 — .autodl — অটো-ডাউনলোড-লিংক ডিটেক্টর + টগল।
 * ধারণা: neoxr/neoxr-bot (MIT) — autodl। এই কমান্ড শুধু টগল করে আর
 * PURE ডিটেক্টর দেয়; ইনবাউন্ড-মেসেজে প্রয়োগ (ডাউনলোড করা) মার্জ নোট M-1
 * (main.js মেসেজ-হ্যান্ডলারে ওয়্যারিং) — এই ব্যাচে নয়।
 * ব্যবহার: .autodl (অবস্থা) | .autodl on | .autodl off | .autodl <লিংক>
 * স্টোর: lib/index userGroupData.json-এর `autodl` কী (M1 প্যাটার্ন)।
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

const PLATFORMS = Object.freeze([
    { id: 'youtube', label: 'YouTube', re: /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^ \s]*v=|shorts\/|live\/|embed\/)|youtu\.be\/)[\w-]{6,}[^\s]*/gi },
    { id: 'tiktok', label: 'TikTok', re: /(?:https?:\/\/)?(?:www\.)?(?:tiktok\.com\/@[\w.\-]+\/video\/\d+|vt\.tiktok\.com\/[\w]+|vm\.tiktok\.com\/[\w]+)[^\s]*/gi },
    { id: 'facebook', label: 'Facebook', re: /(?:https?:\/\/)?(?:www\.|m\.|web\.)?(?:facebook\.com\/(?:watch\/?\?v=|reel\/|share\/[vr]\/|videos?\/)|fb\.watch\/)[\w/?=&.\-~%]+/gi },
    { id: 'instagram', label: 'Instagram', re: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[\w-]+\/?[^\s]*/gi },
    { id: 'mediafire', label: 'MediaFire', re: /(?:https?:\/\/)?(?:www\.)?mediafire\.com\/file\/[\w]+\/[^\s]+/gi },
    { id: 'gdrive', label: 'Google Drive', re: /(?:https?:\/\/)?drive\.google\.com\/file\/d\/[\w-]+\/?[^\s]*/gi },
    { id: 'pinterest', label: 'Pinterest', re: /(?:https?:\/\/)?(?:www\.)?pinterest\.com\/pin\/\d+[^\s]*/gi }
]);

function detectDownloadLinks(text) {
    const found = [];
    const seen = new Set();
    for (const p of PLATFORMS) {
        p.re.lastIndex = 0;
        let m;
        while ((m = p.re.exec(String(text || ''))) !== null) {
            const url = m[0].replace(/[),.;]+$/, '');
            if (!seen.has(url)) { seen.add(url); found.push({ platform: p.id, label: p.label, url }); }
            if (m[0].length === 0) p.re.lastIndex++;
        }
    }
    return found;
}

let storeOverride = null;
function loadStore() {
    if (storeOverride) return storeOverride;
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return { data: {}, save: null };
}
const memFallback = new Map();
function getToggle(chatId) {
    if (storeOverride) return !!storeOverride.get(chatId);
    const store = loadStore();
    if (store && store.data && store.data.autodl) return !!store.data.autodl[chatId];
    return !!memFallback.get(chatId);
}
function setToggle(chatId, on) {
    if (storeOverride) { storeOverride.set(chatId, on); return; }
    const store = loadStore();
    try {
        if (store && store.data) {
            store.data.autodl = store.data.autodl || {};
            store.data.autodl[chatId] = on;
            if (typeof store.save === 'function') store.save(store.data);
            return;
        }
    } catch {}
    memFallback.set(chatId, on);
}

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
    return !!root && normalizeDigits(getSender(message)) === root;
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
async function requireGroupAdmin(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) return true;
    if (isOwnerSender(message)) return true;
    let r;
    try { r = await isAdmin(sock, chatId, getSender(message)); } catch {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
        return false;
    }
    if (!r || !r.isBotAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin)); return false; }
    if (!r.isSenderAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin)); return false; }
    return true;
}

async function autodlCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const raw = args.join(' ');
        const links = detectDownloadLinks(raw);
        if (links.length) {
            const lines = links.map((l) => `• ${l.label}: ${l.url}`);
            return reply(sock, chatId, message, fmt('info', `ডাউনলোড-যোগ্য লিংক পাওয়া গেছে:\n${lines.join('\n')}`));
        }
        const choice = String(args[0] || '').trim().toLowerCase();
        if (!choice) {
            const on = getToggle(chatId);
            return reply(sock, chatId, message, fmt('info', [
                `অটো-ডাউনলোড: *${on ? 'চালু' : 'বন্ধ'}*`,
                '',
                'চালু করতে: `.autodl on` | বন্ধ করতে: `.autodl off`',
                'সমর্থিত: YouTube, TikTok, Facebook, Instagram, MediaFire, Google Drive, Pinterest'
            ].join('\n')));
        }
        if (choice !== 'on' && choice !== 'off') {
            return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.autodl on` / `.autodl off` — অথবা লিংক দিয়ে যাচাই করুন।'));
        }
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        setToggle(chatId, choice === 'on');
        return reply(sock, chatId, message, fmt('success', choice === 'on' ? 'অটো-ডাউনলোড চালু হয়েছে।' : 'অটো-ডাউনলোড বন্ধ হয়েছে।'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'অটো-ডাউনলোড সেটিং বদলাতে সমস্যা হয়েছে।')); } catch {}
    }
}

autodlCommand.meta = {
    name: 'autodl',
    aliases: ['autodownload'],
    category: 'smart',
    descBengali: 'ডাউনলোড-যোগ্য লিংক শনাক্ত করা ও অটো-ডাউনলোড চালু/বন্ধ করা।',
    usage: '.autodl | .autodl on | .autodl off | .autodl <লিংক>',
    perm: 'group-admin-or-dm'
};
autodlCommand.detectDownloadLinks = detectDownloadLinks;
autodlCommand.getToggle = getToggle;
autodlCommand.setToggle = setToggle;
autodlCommand.setStoreOverride = (store) => { storeOverride = store; };

autodlCommand.detectDownloadLinks = detectDownloadLinks;
autodlCommand.getToggle = getToggle;
autodlCommand.setToggle = setToggle;
module.exports = autodlCommand;
