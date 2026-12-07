'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .aincradhelp
 * রুট ও প্যানেল হেল্প (KernelSU, Magisk, ফিক্স গাইড — সংক্ষিপ্ত)।
 * কোনো বানানো লিংক নয় — শুধু টাস্কে দেওয়া দুটি অফিসিয়াল URL।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const DOWNLOAD_HUB_URL = 'https://prime-web.netlify.app/downloads/aincrad-mods';
const VIDEO_URL = 'https://prime-web.netlify.app/media';
const PREFIX = settings.prefix || '.';

function buildHelpText() {
    return '❓ *AINCRAD হেল্প — রুট ও প্যানেল*\n\n' +
        '🌱 *KernelSU:* KernelSU অ্যাপে মডিউল চালু আছে কি না দেখো; আপডেটের পর রিবুট দাও। রুট না পেলে KernelSU ম্যানেজারে অ্যাপটিকে রুট অনুমতি দাও।\n\n' +
        '🎭 *Magisk:* Magisk অ্যাপে মডিউল তালিকায় AINCRAD মডিউল চালু কি না দেখো; Zygisk চালু থাকতে হবে। মডিউল বদলালে রিবুট দাও।\n\n' +
        '🛠️ *সাধারণ ফিক্স:*\n' +
        '• অ্যাপ ক্র্যাশ করলে: ক্যাশ ক্লিয়ার → রিবুট → আবার খোলো\n' +
        '• কী কাজ না করলে: নতুন কী নাও (.aincradlink থেকে হাব)\n' +
        '• প্যানেল না এলে: সেটআপ ভিডিও দেখো (.aincradvideo)\n\n' +
        '⚠️ ফোনের ব্যাকআপ ছাড়া রুট/মডিউল বদল কোরো না। সমস্যা চলতে থাকলে গ্রুপ অ্যাডমিনকে জানাও।';
}

async function aincradhelpCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const body = buildHelpText();
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • সাহায্য',
            headerSubtitle: '❓ রুট ও প্যানেল গাইড',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '📥 ডাউনলোড হাব', id: `${PREFIX}aincradlink`, type: 'quick_reply' },
                { text: '🎬 সেটআপ ভিডিও', id: `${PREFIX}aincradvideo`, type: 'quick_reply' }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, { text: `${body}\n\n📥 হাব: ${DOWNLOAD_HUB_URL}\n🎬 ভিডিও: ${VIDEO_URL}` }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'সাহায্য আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

aincradhelpCommand.meta = {
    name: 'aincradhelp',
    aliases: [],
    category: 'group',
    descBengali: 'রুট (KernelSU/Magisk) ও প্যানেল ফিক্স গাইড।',
    usage: '.aincradhelp',
    perm: 'any'
};

module.exports = aincradhelpCommand;
module.exports.buildHelpText = buildHelpText;
