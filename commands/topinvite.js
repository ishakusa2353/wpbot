'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .topinvite
 * সাপ্তাহিক টপ ১০ ইনভাইটার লিডারবোর্ড (সোমবার ০০:০০ ঢাকা-সময়ে রিসেট)
 * + রিকোয়েস্টারের "আপনার অবস্থান" লাইন + all-time লাইন।
 * গ্রুপের বাইরে: বিনীতভাবে জানানো হয়। কোনো মেসেজ-স্টোর নয় — শুধু
 * growthEngine-এর ইনভাইট-কাউন্ট পড়া হয়।
 * ইনভাইট লিংক: welcomeHandler.getCachedInviteCode (শেয়ার্ড ১ ঘণ্টা
 * ক্যাশ, লাইভ groupInviteCode) — ফলব্যাক যাচাইকৃত AINCRAD MODE
 * লিংক, শুধু বট অ্যাডমিন না হলে আর ক্যাশ খালি থাকলে। ভুল কোড
 * কখনো বানানো হয় না। (L-1: হার্ডকোড URL আর নিজস্ব ক্যাশ সরিয়ে
 * শেয়ার্ড হেল্পারে নেওয়া — স্ট্রিম ৬ এটা ঠিক করেনি।)
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const growth = require('../lib/group/growthEngine');
const { canonicalUserJid } = require('../lib/group/canonicalId');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

// যাচাইকৃত AINCRAD MODE ইনভাইট (অডিট A) — শুধু ফলব্যাক।
const VERIFIED_INVITE_CODE = 'C3wJph9WCIa9FL1CTqMo1n';
const GROUP_INVITE_URL = `https://chat.whatsapp.com/${VERIFIED_INVITE_CODE}`;
const PREFIX = settings.prefix || '.';

function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}

function digitsOf(jid) {
    return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function progressBar(progress) {
    const filled = Math.max(0, Math.min(10, Math.round((Number(progress) || 0) * 10)));
    return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

function getInviteUrlFallback() {
    return GROUP_INVITE_URL;
}

async function getInviteUrl(sock, chatId) {
    const gid = String(chatId || '');
    // শেয়ার্ড ক্যাশড কোড (welcomeHandler) — lazy require: welcomeHandler
    // টপ-লেভেলে ../index ডাকে, তাই এখানে সরাসরি require করলে সাইকেল-ঝুঁকি।
    try {
        const wh = require('../lib/group/welcomeHandler');
        if (wh && typeof wh.getCachedInviteCode === 'function') {
            const code = await wh.getCachedInviteCode(sock, gid);
            if (typeof code === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(code)) {
                return `https://chat.whatsapp.com/${code}`;
            }
        }
    } catch {}
    return getInviteUrlFallback();
}

function buildBoardText(board, opts = {}) {
    const weekId = opts.weekId || growth.getCurrentWeekId();
    const lines = [`🏆 *টপ ইনভাইটার — এই সপ্তাহ*`, `📅 সপ্তাহ: ${weekId} (সোমবার ০০:০০ ঢাকা-সময়ে রিসেট)`, ''];
    if (!board.length) {
        lines.push('এই সপ্তাহে এখনো কেউ ইনভাইট করেননি। প্রথম ইনভাইটার হও — বন্ধুদের গ্রুপে এনে র‍্যাংক আনলক করো!');
    } else {
        for (let i = 0; i < board.length; i++) {
            const entry = board[i];
            const rank = entry.rank || growth.getRank(entry.count);
            const next = rank.next ? ` → পরের র‍্যাংক: ${rank.next - entry.count} ইনভাইট বাকি` : ' • সর্বোচ্চ র‍্যাংক';
            lines.push(`${i + 1}. @${digitsOf(entry.jid)} — *${entry.count}* ইনভাইট • ${rank.label}`);
            lines.push(`   ${progressBar(rank.progress)}${next}`);
        }
    }
    // "আপনার অবস্থান" — টপ ১০-এ না থাকলেও নিজের লাইন সবসময় দেখাবে।
    const selfWeekly = opts.selfWeekly || { position: null, count: 0 };
    const selfAllTime = opts.selfAllTime || { position: null, count: 0 };
    lines.push('');
    if (selfWeekly.count > 0 && selfWeekly.position) {
        lines.push(`📍 আপনার অবস্থান: #${selfWeekly.position} • ${selfWeekly.count}টি ইনভাইট (এই সপ্তাহ)`);
    } else {
        lines.push('📍 আপনার অবস্থান: এই সপ্তাহে এখনো ইনভাইট নেই — প্রথম ইনভাইটে বোর্ডে উঠো!');
    }
    if (selfAllTime.count > 0 && selfAllTime.position) {
        lines.push(`🕒 All-time: #${selfAllTime.position} • ${selfAllTime.count}টি ইনভাইট`);
    } else {
        lines.push('🕒 All-time: এখনো ০টি ইনভাইট');
    }
    const champion = opts.champion;
    if (champion && champion.jid) {
        lines.push(`👑 গত সপ্তাহের চ্যাম্পিয়ন: @${digitsOf(champion.jid)} (${champion.count}টি ইনভাইট)`);
    }
    return lines.join('\n');
}

async function topinviteCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const sender = getSender(message);
        // M-2: growth-লুকআপ canonical পরিচয়ে — LID/PN এক বাকেটে।
        // mentions-এ কখনো canonical নয়, আসল sender-JID-ই থাকে।
        const canonicalSender = canonicalUserJid(sender);
        const board = growth.getWeeklyLeaderboard(chatId, 10);
        const selfWeekly = growth.getWeeklyPosition(chatId, canonicalSender);
        const selfAllTime = growth.getAllTimePosition(chatId, canonicalSender);
        const champion = growth.getChampion(chatId);
        const body = buildBoardText(board, {
            weekId: growth.getCurrentWeekId(),
            selfWeekly,
            selfAllTime,
            champion
        });
        const mentions = board.map((e) => String(e.jid));
        if (sender && !mentions.includes(String(sender))) mentions.push(String(sender));
        if (champion && champion.jid && !mentions.includes(String(champion.jid))) {
            mentions.push(String(champion.jid));
        }
        const inviteUrl = await getInviteUrl(sock, chatId);
        const inviteText = encodeURIComponent(
            `⚡ AINCRAD MODE গ্রুপে জয়েন করো — প্রতিদিনের অ্যাক্সেস কী, সেটআপ গাইড আর স্কোয়াড আড্ডা এক জায়গায়!\n${inviteUrl}`
        );
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • টপ ইনভাইটার',
            headerSubtitle: '🏆 ইনভাইট করো, র‍্যাংক আনলক করো',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '🚀 বন্ধুদের ইনভাইট', type: 'cta_url', url: `https://wa.me/?text=${inviteText}` },
                { text: '🎖️ আমার র‍্যাংক', id: `${PREFIX}myrank`, type: 'quick_reply' },
                { text: '👥 স্কোয়াড', id: `${PREFIX}squad`, type: 'quick_reply' }
            ],
            mentions,
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, {
                text: `${body}\n\n🚀 বন্ধুদের ইনভাইট: ${inviteUrl}`,
                mentions
            }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'লিডারবোর্ড আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

topinviteCommand.meta = {
    name: 'topinvite',
    aliases: [],
    category: 'group',
    descBengali: 'সাপ্তাহিক টপ ১০ ইনভাইটার লিডারবোর্ড + নিজের অবস্থান দেখানো।',
    usage: '.topinvite',
    perm: 'any'
};

module.exports = topinviteCommand;
module.exports.buildBoardText = buildBoardText;
module.exports.getInviteUrl = getInviteUrl;
module.exports.VERIFIED_INVITE_CODE = VERIFIED_INVITE_CODE;
