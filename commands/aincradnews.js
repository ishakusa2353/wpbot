'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .aincradnews <মেসেজ>
 * শুধু ওনার/গ্রুপ-অ্যাডমিন: প্রিমিয়াম 📢 OFFICIAL UPDATE কার্ড গ্রুপে পাঠায়।
 * L-5: sudo-টিয়ার বাদ — isStrictOwner (ওনার-মাত্র, sudo নয়) + গ্রুপ-অ্যাডমিন
 * (lib/isAdmin — isSenderAdmin)। নিউজ-বডি ১০০০ অক্ষরে ক্যাপ।
 * আর্গ না থাকলে শেষ ব্রডকাস্ট দেখায় (data/aincrad_news.json-এ atomic write)।
 */
const fs = require('fs');
const path = require('path');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const isOwnerLib = require('../lib/isOwner');
const isAdmin = require('../lib/isAdmin');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const DOWNLOAD_HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const VIDEO_URL = 'https://prime-web.netlify.app/media';
// নিউজ-বডি ক্যাপ (L-5) — কার্ড-সীমা ছাড়ানো বিশাল বডি ঠেকাতে।
const MAX_NEWS_CHARS = 1000;
// শেষ ব্রডকাস্ট — growth-স্টোরের প্যাটার্নে atomic write (tmp + rename)।
const NEWS_FILE = process.env.AINCRAD_NEWS_DATA_FILE
    || path.join(__dirname, '..', 'data', 'aincrad_news.json');

function loadLastBroadcast() {
    try {
        const parsed = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8'));
        if (parsed && typeof parsed.text === 'string' && parsed.text) return parsed;
    } catch {}
    return null;
}

function saveLastBroadcast(text) {
    try {
        const dir = path.dirname(NEWS_FILE);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${NEWS_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ text, at: Date.now() }, null, 2), 'utf8');
        fs.renameSync(tmp, NEWS_FILE);
        return true;
    } catch {
        return false;
    }
}

function formatDhakaTime(ms) {
    try {
        return new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
        return '';
    }
}

function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}

function getMessageText(message) {
    return (message && message.message
        && (message.message.conversation
            || message.message.extendedTextMessage?.text
            || '')) || '';
}

function getArgsText(message, args) {
    if (typeof args === 'string' && args.trim()) return args.trim();
    const text = getMessageText(message).trim();
    const firstSpace = text.indexOf(' ');
    return firstSpace === -1 ? '' : text.slice(firstSpace + 1).trim();
}

async function aincradnewsCommand(sock, chatId, message, args) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const sender = getSender(message);
        let allowed = Boolean(message?.key?.fromMe);
        if (!allowed) {
            // ওনার-মাত্র — sudo (Tier 3) এখানে পাস করে না (L-5)।
            try { allowed = Boolean(await isOwnerLib.isStrictOwner(sender, sock, chatId)); } catch {}
        }
        if (!allowed) {
            try {
                const adminStatus = await isAdmin(sock, chatId, sender);
                allowed = Boolean(adminStatus && adminStatus.isSenderAdmin);
            } catch {
                await sock.sendMessage(chatId, { text: MODERATION.gate.adminCheckFailed }, { quoted: message });
                return;
            }
        }
        if (!allowed) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.senderAdmin }, { quoted: message });
            return;
        }
        const newsRaw = getArgsText(message, args);
        if (!newsRaw) {
            // নো-আর্গ: শেষ ব্রডকাস্ট দেখাও; কখনো না পাঠানো হলে usage।
            const last = loadLastBroadcast();
            if (!last) {
                await sock.sendMessage(chatId, {
                    text: '📢 আপডেট পাঠাতে মেসেজ লেখো:\n.aincradnews <তোমার আপডেট>\n\nএখনো কোনো ব্রডকাস্ট পাঠানো হয়নি।'
                }, { quoted: message });
                return;
            }
            const when = last.at ? `\n\n🕒 শেষ ব্রডকাস্ট: ${formatDhakaTime(last.at)} (ঢাকা)` : '';
            await sock.sendMessage(chatId, {
                text: `📢 *শেষ ব্রডকাস্ট — AINCRAD MODE*\n\n${last.text}${when}`
            }, { quoted: message });
            return;
        }
        // দৈর্ঘ্য-ক্যাপ ১০০০ অক্ষর (L-5) — বেশি হলে ছেঁটে পাঠানো হয়।
        const news = newsRaw.slice(0, MAX_NEWS_CHARS);
        const body = `📢 *OFFICIAL UPDATE — AINCRAD MODE*\n\n${news}`;
        saveLastBroadcast(news);
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • অফিসিয়াল আপডেট',
            headerSubtitle: '📢 ওনার / অ্যাডমিন ঘোষণা',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: DOWNLOAD_HUB_URL },
                { text: '🎬 সেটআপ ভিডিও', type: 'cta_url', url: VIDEO_URL }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, {
                text: `${body}\n\n📥 ডাউনলোড হাব: ${DOWNLOAD_HUB_URL}\n🎬 সেটআপ ভিডিও: ${VIDEO_URL}`
            }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'আপডেট পাঠাতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

aincradnewsCommand.meta = {
    name: 'aincradnews',
    aliases: [],
    category: 'group',
    descBengali: 'অফিসিয়াল আপডেট কার্ড গ্রুপে পাঠানো (ওনার/অ্যাডমিন)।',
    usage: '.aincradnews <মেসেজ>',
    perm: 'owner-admin'
};

module.exports = aincradnewsCommand;
module.exports.MAX_NEWS_CHARS = MAX_NEWS_CHARS;
module.exports.loadLastBroadcast = loadLastBroadcast;
module.exports.saveLastBroadcast = saveLastBroadcast;
