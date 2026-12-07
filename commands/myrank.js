'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .myrank
 * নিজের ইনভাইট-র‍্যাংক, কাউন্ট, পরের র‍্যাংক পর্যন্ত প্রগ্রেস বার।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const growth = require('../lib/group/growthEngine');
const { canonicalUserJid } = require('../lib/group/canonicalId');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const PREFIX = settings.prefix || '.';

function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}

function progressBar(progress) {
    const filled = Math.max(0, Math.min(10, Math.round((Number(progress) || 0) * 10)));
    return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

function buildRankText(count, rank) {
    const pct = Math.round((rank.progress || 0) * 100);
    const nextLine = rank.next === null
        ? '👑 তুমি সর্বোচ্চ র‍্যাংকে আছো — VIP Legend!'
        : `🎯 পরের র‍্যাংক: ${growth.getRank(rank.next).label} — আর ${rank.next - count} ইনভাইট বাকি`;
    return `🎖️ *আমার র‍্যাংক*\n\n` +
        `বর্তমান র‍্যাংক: ${rank.label}\n` +
        `ইনভাইট: *${count}*টি\n` +
        `${progressBar(rank.progress)} ${pct}%\n` +
        `${nextLine}`;
}

async function myrankCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const sender = getSender(message);
        // M-2: growth-লুকআপ canonical পরিচয়ে — LID/PN এক বাকেটে।
        const count = growth.getInviteCount(chatId, canonicalUserJid(sender));
        const rank = growth.getRank(count);
        const body = buildRankText(count, rank);
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • আমার র‍্যাংক',
            headerSubtitle: `🎖️ ${rank.label}`,
            headerType: 'text',
            buttons: [
                { text: '🏆 টপ ইনভাইটার', id: `${PREFIX}topinvite`, type: 'quick_reply' },
                { text: '👥 স্কোয়াড', id: `${PREFIX}squad`, type: 'quick_reply' }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, { text: body }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'র‍্যাংক আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

myrankCommand.meta = {
    name: 'myrank',
    aliases: [],
    category: 'group',
    descBengali: 'নিজের ইনভাইট-র‍্যাংক ও প্রগ্রেস দেখানো।',
    usage: '.myrank',
    perm: 'any'
};

module.exports = myrankCommand;
module.exports.buildRankText = buildRankText;
