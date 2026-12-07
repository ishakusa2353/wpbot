'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .aincradvideo
 * সেটআপ ভিডিও গাইড — অফিসিয়াল মিডিয়া পাতার লিংক। কোনো বানানো লিংক নয়।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const VIDEO_URL = 'https://prime-web.netlify.app/media';
const DOWNLOAD_HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const PREFIX = settings.prefix || '.';

function buildVideoText() {
    return '🎬 *AINCRAD সেটআপ ভিডিও গাইড*\n\n' +
        `▶️ ভিডিও: ${VIDEO_URL}\n\n` +
        '📌 ভিডিওতে যা দেখানো আছে:\n' +
        '1️⃣ অফিসিয়াল হাব থেকে ফাইল ডাউনলোড\n' +
        '2️⃣ ইনস্টল ও প্রথম সেটআপ\n' +
        '3️⃣ প্রতিদিনের অ্যাক্সেস কী নেওয়ার নিয়ম\n\n' +
        '❓ আটকে গেলে: .aincradhelp';
}

async function aincradvideoCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const body = buildVideoText();
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • সেটআপ ভিডিও',
            headerSubtitle: '🎬 ধাপে ধাপে গাইড',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '🎬 ভিডিও দেখো', type: 'cta_url', url: VIDEO_URL },
                { text: '📥 ডাউনলোড হাব', id: `${PREFIX}aincradlink`, type: 'quick_reply' },
                { text: '❓ সাহায্য', id: `${PREFIX}aincradhelp`, type: 'quick_reply' }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, { text: `${body}\n\n📥 ডাউনলোড হাব: ${DOWNLOAD_HUB_URL}` }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'ভিডিও গাইড আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

aincradvideoCommand.meta = {
    name: 'aincradvideo',
    aliases: [],
    category: 'group',
    descBengali: 'AINCRAD সেটআপ ভিডিও গাইডের লিংক।',
    usage: '.aincradvideo',
    perm: 'any'
};

module.exports = aincradvideoCommand;
module.exports.buildVideoText = buildVideoText;
