'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .aincradlink
 * অফিসিয়াল ডাউনলোড হাব + ভার্সন-তথ্য। ভার্সন নম্বর বানানো হয় না —
 * সর্বশেষ ভার্সন হাব পাতায় দেখা যায় (একমাত্র অফিসিয়াল উৎস)।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const DOWNLOAD_HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const VIDEO_URL = 'https://prime-web.netlify.app/media';
const PREFIX = settings.prefix || '.';

function buildLinkText() {
    return '📥 *AINCRAD ডাউনলোড — অফিসিয়াল হাব*\n\n' +
        `🔗 হাব: ${DOWNLOAD_HUB_URL}\n\n` +
        '📌 সর্বশেষ ভার্সন ও ফাইল হাব পাতায় দেখো — সেখানেই অফিসিয়াল রিলিজ থাকে।\n' +
        '⚠️ অন্য কোনো লিংক থেকে ডাউনলোড কোরো না — ভুয়া/বদলানো ফাইল হতে পারে।\n' +
        '🎬 সেটআপ ভিডিও: .aincradvideo';
}

async function aincradlinkCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const body = buildLinkText();
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • ডাউনলোড',
            headerSubtitle: '📥 অফিসিয়াল হাব',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: DOWNLOAD_HUB_URL },
                { text: '🎬 সেটআপ ভিডিও', id: `${PREFIX}aincradvideo`, type: 'quick_reply' },
                { text: '❓ সাহায্য', id: `${PREFIX}aincradhelp`, type: 'quick_reply' }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, { text: `${body}\n\n🎬 সেটআপ ভিডিও: ${VIDEO_URL}` }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'ডাউনলোড লিংক আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

aincradlinkCommand.meta = {
    name: 'aincradlink',
    aliases: [],
    category: 'group',
    descBengali: 'অফিসিয়াল AINCRAD ডাউনলোড লিংক ও ভার্সন-তথ্য।',
    usage: '.aincradlink',
    perm: 'any'
};

module.exports = aincradlinkCommand;
module.exports.buildLinkText = buildLinkText;
